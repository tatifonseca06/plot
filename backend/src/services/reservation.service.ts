import type { Prisma } from "../generated/prisma/client.js";
import { atomic, assertManager, type Actor } from "./transaction.js";
import { queueJoinedEmail, queueConfirmationEmail } from "./email.service.js";
import { HttpError } from "../errors.js";

export async function reserve(occurrenceId: string, user: Actor) {
  return atomic((tx) => reserveInTransaction(tx, occurrenceId, user));
}

export async function reserveInTransaction(
  tx: Prisma.TransactionClient,
  occurrenceId: string,
  user: Actor,
  payment?: { sessionId: string; attemptId: string },
) {
  const occurrence = await tx.occurrence.findUniqueOrThrow({
    where: { id: occurrenceId },
    include: {
      experience: {
        include: {
          group: {
            include: {
              members: { where: { userId: user.id } },
              selectedProposal: true,
            },
          },
        },
      },
    },
  });
  const plan = occurrence.experience;
  if (
    plan.visibility === "PRIVATE" &&
    plan.ownerId !== user.id &&
    !plan.group?.members.length
  )
    throw new HttpError(404, "NOT_FOUND", "Plan no encontrado.");
  if (
    plan.group &&
    (!plan.group.closed ||
      plan.group.selectedProposal?.occurrenceId !== occurrenceId)
  )
    throw new HttpError(
      409,
      "UNDECIDED",
      "Primero elijan una fecha dentro del grupo.",
    );
  if (
    plan.deletedAt ||
    occurrence.status !== "SCHEDULED" ||
    occurrence.experience.status !== "PUBLISHED" ||
    occurrence.startsAt <= new Date()
  )
    throw new HttpError(
      409,
      "UNAVAILABLE",
      "Esta fecha ya no admite reservas.",
    );
  const existing = await tx.reservation.findUnique({
    where: { userId_occurrenceId: { userId: user.id, occurrenceId } },
  });
  if (existing?.status === "CONFIRMED") return existing;
  if ((plan.price ?? 0) > 0 && !payment)
    throw new HttpError(
      402,
      "PAYMENT_REQUIRED",
      "Confirma tu cupo pagando con Stripe.",
    );
  const held = await tx.checkoutAttempt.count({
    where: {
      occurrenceId,
      status: "PENDING",
      expiresAt: { gt: new Date() },
      ...(payment ? { id: { not: payment.attemptId } } : {}),
    },
  });
  const occupied = await tx.reservation.count({
    where: { occurrenceId, status: "CONFIRMED" },
  });
  if (occupied + held >= occurrence.capacity)
    throw new HttpError(409, "FULL", "Ya no quedan cupos para esta fecha.");
  if (plan.group) {
    await tx.roomMember.upsert({
      where: { roomId_userId: { roomId: plan.group.id, userId: user.id } },
      create: { roomId: plan.group.id, userId: user.id },
      update: {},
    });
    await queueJoinedEmail(tx, plan.group.id, user.id);
  }
  const reservation = await tx.reservation.upsert({
    where: { userId_occurrenceId: { userId: user.id, occurrenceId } },
    create: {
      userId: user.id,
      occurrenceId,
      stripeSessionId: payment?.sessionId,
    },
    update: {
      status: "CONFIRMED",
      stripeSessionId: payment?.sessionId ?? null,
      attended: false,
      confirmationVersion: { increment: 1 },
    },
  });
  await queueConfirmationEmail(tx, reservation.id);
  return reservation;
}

export async function cancelReservation(id: string, user: Actor) {
  return atomic(async (tx) => {
    const reservation = await tx.reservation.findFirstOrThrow({
      where: { id, userId: user.id },
      include: { occurrence: true },
    });
    if (reservation.status === "CANCELLED") return reservation;
    if (reservation.occurrence.startsAt <= new Date())
      throw new HttpError(
        409,
        "STARTED",
        "Solo puedes cancelar antes del inicio.",
      );
    await tx.checkoutAttempt.updateMany({
      where: { reservationId: id, status: "COMPLETED" },
      data: { status: "CANCELLED" },
    });
    return tx.reservation.update({
      where: { id },
      data: { status: "CANCELLED" },
    });
  });
}

export async function changeOccurrence(
  id: string,
  status: "CANCELLED" | "COMPLETED",
  user: Actor,
) {
  return atomic(async (tx) => {
    const occurrence = await tx.occurrence.findUniqueOrThrow({
      where: { id },
      include: { experience: true },
    });
    assertManager(occurrence.experience.ownerId, user);
    if (occurrence.status !== "SCHEDULED")
      throw new HttpError(409, "CLOSED", "La fecha ya está cerrada.");
    if (status === "COMPLETED" && occurrence.endsAt > new Date())
      throw new HttpError(
        409,
        "NOT_FINISHED",
        "Espera a que termine la experiencia.",
      );
    if (status === "CANCELLED") {
      await tx.checkoutAttempt.updateMany({
        where: { occurrenceId: id, status: "COMPLETED" },
        data: { status: "CANCELLED" },
      });
      const groups = await tx.room.findMany({
        where: {
          experienceId: occurrence.experienceId,
          selectedProposal: { occurrenceId: id },
        },
        select: { id: true },
      });
      const groupIds = groups.map((group) => group.id);
      await tx.vote.deleteMany({ where: { roomId: { in: groupIds } } });
      await tx.room.updateMany({
        where: { id: { in: groupIds } },
        data: { closed: false, selectedProposalId: null },
      });
      await tx.missionCompletion.deleteMany({
        where: { reservation: { occurrenceId: id } },
      });
      await tx.reservation.updateMany({
        where: { occurrenceId: id },
        data: { status: "CANCELLED", attended: false },
      });
    }
    return tx.occurrence.update({ where: { id }, data: { status } });
  });
}
