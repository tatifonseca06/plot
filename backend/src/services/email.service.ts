import { createSmtpTransport } from "./smtp.js";
import { randomUUID } from "node:crypto";
import type { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../db.js";
import { config } from "../config.js";
import { eventEmail } from "./email-template.js";

// Outbox entries are committed together with membership/reservation changes.
export async function queueJoinedEmail(
  tx: Prisma.TransactionClient,
  roomId: string,
  userId: string,
) {
  const room = await tx.room.findUniqueOrThrow({
    where: { id: roomId },
    include: {
      experience: true,
      selectedProposal: { include: { occurrence: true } },
    },
  });
  if (!room.experience) return;
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
  const occurrence = room.selectedProposal?.occurrence;
  const content = eventEmail({
    kind: "PLAN_JOINED",
    fullName: user.fullName,
    title: room.experience.title,
    location: occurrence?.location,
    startsAt: occurrence?.startsAt,
    endsAt: occurrence?.endsAt,
    url: new URL(`/salas/${roomId}`, config.FRONTEND_URL).href,
    timeZone: config.EMAIL_TIME_ZONE,
  });
  await tx.emailNotification.upsert({
    where: { dedupeKey: `joined:${room.experience.id}:${userId}` },
    update: {},
    create: {
      dedupeKey: `joined:${room.experience.id}:${userId}`,
      kind: "PLAN_JOINED",
      userId,
      experienceId: room.experience.id,
      recipient: user.email,
      ...content,
    },
  });
}
export async function queueConfirmationEmail(
  tx: Prisma.TransactionClient,
  reservationId: string,
) {
  const r = await tx.reservation.findUniqueOrThrow({
    where: { id: reservationId },
    include: {
      user: true,
      occurrence: { include: { experience: { include: { group: true } } } },
    },
  });
  const plan = r.occurrence.experience;
  const content = eventEmail({
    kind: "RSVP_CONFIRMED",
    fullName: r.user.fullName,
    title: plan.title,
    location: r.occurrence.location,
    startsAt: r.occurrence.startsAt,
    endsAt: r.occurrence.endsAt,
    url: new URL(
      plan.group ? `/salas/${plan.group.id}` : "/reservas",
      config.FRONTEND_URL,
    ).href,
    timeZone: config.EMAIL_TIME_ZONE,
  });
  const dedupeKey = `confirmed:${r.id}:${r.confirmationVersion}`;
  await tx.emailNotification.upsert({
    where: { dedupeKey },
    update: {},
    create: {
      dedupeKey,
      kind: "RSVP_CONFIRMED",
      userId: r.userId,
      experienceId: plan.id,
      reservationId: r.id,
      recipient: r.user.email,
      ...content,
    },
  });
}

type DeliveryOptions = {
  smtpTransport?: Pick<ReturnType<typeof createSmtpTransport>, "sendMail">;
  apiKey?: string;
  sender?: string;
  transport?: typeof fetch;
  now?: Date;
};
export async function deliverPendingEmails(
  userId?: string,
  options: DeliveryOptions = {},
) {
  if (config.NODE_ENV === "test" && !options.transport && !options.smtpTransport)
    return { configured: false, accepted: 0, pending: true };
  const apiKey = options.apiKey ?? config.RESEND_API_KEY;
  const smtp = options.smtpTransport ?? (!options.transport && !options.apiKey && config.SMTP_USER && config.SMTP_PASS
    ? createSmtpTransport() : null);
  const sender = options.sender ?? (smtp ? config.SMTP_USER : config.EMAIL_FROM);
  if ((!smtp && !apiKey) || !sender)
    return { configured: false, accepted: 0, pending: true };
  const transport = options.transport ?? fetch;
  const now = options.now ?? new Date();
  const eligible = {
    ...(userId ? { userId } : {}),
    OR: [
      { status: "PENDING" as const, nextAttemptAt: { lte: now } },
      { status: "SENDING" as const, leaseUntil: { lt: now } },
    ],
  };
  const jobs = await prisma.emailNotification.findMany({
    where: eligible,
    orderBy: [{ createdAt: "asc" }, { kind: "asc" }, { id: "asc" }],
    take: 5,
  });
  let accepted = 0;
  for (const job of jobs) {
    const token = randomUUID();
    const claim = await prisma.emailNotification.updateMany({
      where: { id: job.id, ...eligible },
      data: {
        status: "SENDING",
        leaseToken: token,
        leaseUntil: new Date(now.getTime() + 120000),
        firstAttemptAt: job.firstAttemptAt ?? now,
        sender: job.sender ?? `Plot <${sender}>`,
        attempts: { increment: 1 },
      },
    });
    if (!claim.count) continue;
    const owned = { id: job.id, leaseToken: token };
    // SMTP cannot deduplicate an ambiguous delivery or a worker crash.
    if (smtp && job.status === "SENDING") {
      await prisma.emailNotification.updateMany({ where: owned, data: {
        status: "FAILED", lastError: "SMTP_DELIVERY_UNCERTAIN", leaseUntil: null,
      } });
      continue;
    }
    // Resend deduplicates for 24h. Never automatically retry an uncertain send
    // beyond that window; manual review is safer than sending a duplicate.
    if (
      job.firstAttemptAt &&
      now.getTime() - job.firstAttemptAt.getTime() >= 23 * 3600000
    ) {
      await prisma.emailNotification.updateMany({
        where: owned,
        data: {
          status: "FAILED",
          lastError: "IDEMPOTENCY_WINDOW_EXPIRED",
          leaseUntil: null,
        },
      });
      continue;
    }
    const plan = await prisma.experience.findUnique({
      where: { id: job.experienceId },
    });
    const reservation = job.reservationId
      ? await prisma.reservation.findUnique({
          where: { id: job.reservationId },
          include: { occurrence: true },
        })
      : null;
    const stale =
      !plan ||
      plan.status !== "PUBLISHED" ||
      (job.reservationId &&
        (!reservation ||
          reservation.status !== "CONFIRMED" ||
          reservation.occurrence.status !== "SCHEDULED" ||
          reservation.occurrence.startsAt <= now ||
          job.dedupeKey !==
            `confirmed:${reservation.id}:${reservation.confirmationVersion}`));
    if (stale) {
      await prisma.emailNotification.updateMany({
        where: owned,
        data: {
          status: "SKIPPED",
          lastError: "EVENT_NO_LONGER_CURRENT",
          leaseUntil: null,
        },
      });
      continue;
    }
    try {
      let providerId: string;
      if (smtp) {
        const result = await smtp.sendMail({
          from: job.sender ?? `Plot <${sender}>`, to: job.recipient,
          subject: job.subject, html: job.html, text: job.text,
          messageId: `<plot-${job.id}@${sender.split("@")[1]}>`,
        });
        if (!result.accepted.length) throw new Error("SMTP_REJECTED");
        providerId = result.messageId;
      } else {
        const response = await transport("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            "Idempotency-Key": `plot/${job.id}`,
          },
          body: JSON.stringify({
            from: job.sender ?? `Plot <${sender}>`,
            to: [job.recipient],
            subject: job.subject,
            html: job.html,
            text: job.text,
          }),
          signal: AbortSignal.timeout(6000),
        });
        if (!response.ok) throw new Error(`PROVIDER_HTTP_${response.status}`);
        const payload = (await response.json()) as { id?: string };
        if (!payload.id || typeof payload.id !== "string")
          throw new Error("INVALID_PROVIDER_RESPONSE");
        providerId = payload.id;
      }
      await prisma.emailNotification.updateMany({
        where: owned,
        data: {
          status: "SENT",
          providerId,
          sentAt: now,
          lastError: null,
          leaseUntil: null,
        },
      });
      accepted++;
    } catch (error) {
      // Persist only safe error codes, never response bodies, tokens or addresses.
      const code =
        error instanceof Error &&
        /^PROVIDER_HTTP_\d+$|^INVALID_PROVIDER_RESPONSE$/.test(error.message)
          ? error.message
          : "DELIVERY_UNCERTAIN";
      await prisma.emailNotification.updateMany({
        where: owned,
        data: {
          status: smtp || job.attempts >= 4 ? "FAILED" : "PENDING",
          lastError: smtp ? "SMTP_DELIVERY_FAILED_OR_UNCERTAIN" : code,
          nextAttemptAt: new Date(
            now.getTime() + Math.min(3600000, 60000 * 2 ** job.attempts),
          ),
          leaseUntil: null,
        },
      });
    }
  }
  return { configured: true, accepted };
}
// Email delivery must never turn a committed registration into an HTTP error.
export async function flushUserEmails(userId: string) {
  try {
    await deliverPendingEmails(userId);
  } catch {
    console.error("EMAIL_DELIVERY_DEFERRED");
  }
}
