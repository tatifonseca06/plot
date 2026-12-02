import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { prisma } from "../src/db.js";
import { config } from "../src/config.js";
import { atomic } from "../src/services/transaction.js";
import { createPlan, planSchema } from "../src/services/plan.service.js";
import { joinRoom } from "../src/services/room.service.js";
import {
  reserve,
  cancelReservation,
} from "../src/services/reservation.service.js";
import {
  deliverPendingEmails,
  queueJoinedEmail,
} from "../src/services/email.service.js";
import { eventEmail } from "../src/services/email-template.js";

if (new URL(process.env.DATABASE_URL!).pathname !== "/plot_test")
  throw new Error("Solo plot_test");
config.RESEND_API_KEY = undefined;
config.EMAIL_FROM = undefined;
config.SMTP_USER = undefined;
config.SMTP_PASS = undefined;

test("Correos de eventos: transacciones, reintentos y duplicados", async (t) => {
  const ids: string[] = [];
  const sent: {
    key: string;
    body: { to: string[]; subject: string; html: string; text: string };
  }[] = [];
  const transport: typeof fetch = async (_input, init) => {
    sent.push({
      key: new Headers(init?.headers).get("Idempotency-Key")!,
      body: JSON.parse(String(init?.body)),
    });
    return new Response(JSON.stringify({ id: randomUUID() }), { status: 200 });
  };
  const options = {
    apiKey: "fake-for-local-test",
    sender: "plot@example.test",
    transport,
  };
  try {
    const owner = await prisma.user.create({
      data: {
        email: `${randomUUID()}@plot.test`,
        fullName: "Organiza",
        passwordHash: "unused",
      },
    });
    ids.push(owner.id);
    const member = await prisma.user.create({
      data: {
        email: `${randomUUID()}@plot.test`,
        fullName: "Amiga <script>",
        passwordHash: "unused",
      },
    });
    ids.push(member.id);
    const other = await prisma.user.create({
      data: {
        email: `${randomUUID()}@plot.test`,
        fullName: "Otra amiga",
        passwordHash: "unused",
      },
    });
    ids.push(other.id);
    const plan = await createPlan(
      planSchema.parse({
        title: "Café & amigos <img>",
        schedule: "FIXED",
        firstOccurrence: {
          startsAt: new Date(Date.now() + 86400000).toISOString(),
          endsAt: new Date(Date.now() + 90000000).toISOString(),
          location: "Café central <b>",
          capacity: 10,
        },
      }),
      owner,
    );
    const occurrence = await prisma.occurrence.findFirstOrThrow({
      where: { experienceId: plan.id },
    });
    let reservationId = "";
    await t.test(
      "Unirse registra un solo correo sin reservar ni enviar si falta configuración",
      async () => {
        await joinRoom(plan.invitationCode, member.id);
        await joinRoom(plan.invitationCode, member.id);
        const jobs = await prisma.emailNotification.findMany({
          where: { userId: member.id },
        });
        assert.equal(jobs.length, 1);
        assert.equal(jobs[0].kind, "PLAN_JOINED");
        assert.equal(jobs[0].recipient, member.email);
        assert.match(jobs[0].text, /todavía no reserva/);
        assert.ok(!jobs[0].html.includes("<script>"));
        assert.match(jobs[0].html, /&lt;script&gt;/);
        assert.equal(
          await prisma.reservation.count({ where: { userId: member.id } }),
          0,
        );
        assert.equal((await deliverPendingEmails(member.id)).configured, false);
        assert.equal(
          (
            await prisma.emailNotification.findUniqueOrThrow({
              where: { id: jobs[0].id },
            })
          ).attempts,
          0,
        );
      },
    );
    await t.test(
      "Confirmar cupo crea el segundo correo y repetir la acción no lo duplica",
      async () => {
        const r = await reserve(occurrence.id, member);
        reservationId = r.id;
        await reserve(occurrence.id, member);
        const jobs = await prisma.emailNotification.findMany({
          where: { userId: member.id },
        });
        assert.equal(jobs.length, 2);
        const confirmation = jobs.find((j) => j.kind === "RSVP_CONFIRMED")!;
        assert.match(confirmation.text, /tu cupo quedó reservado/);
        assert.match(confirmation.text, /America\/Guayaquil/);
        assert.ok(confirmation.html.includes("Café central &lt;b&gt;"));
      },
    );
    await t.test(
      "Dos procesos concurrentes no envían el mismo correo dos veces",
      async () => {
        await Promise.all([
          deliverPendingEmails(member.id, options),
          deliverPendingEmails(member.id, options),
        ]);
        assert.equal(sent.length, 2);
        assert.equal(new Set(sent.map((s) => s.key)).size, 2);
        assert.ok(sent.every((s) => s.body.to[0] === member.email));
        assert.equal(
          await prisma.emailNotification.count({
            where: { userId: member.id, status: "SENT" },
          }),
          2,
        );
        await deliverPendingEmails(member.id, options);
        assert.equal(sent.length, 2);
      },
    );
    await t.test(
      "Un fallo de transacción no deja un correo huérfano",
      async () => {
        await assert.rejects(
          atomic(async (tx) => {
            await queueJoinedEmail(tx, plan.roomId, other.id);
            throw new Error("rollback");
          }),
        );
        assert.equal(
          await prisma.emailNotification.count({ where: { userId: other.id } }),
          0,
        );
      },
    );
    await t.test(
      "Fallo del proveedor preserva inscripción; el reintento usa el mismo contenido y clave",
      async () => {
        await joinRoom(plan.invitationCode, other.id);
        const failedCalls: { key: string; body: string }[] = [];
        const unavailable: typeof fetch = async (_input, init) => {
          failedCalls.push({
            key: new Headers(init?.headers).get("Idempotency-Key")!,
            body: String(init?.body),
          });
          return new Response("Do not persist provider details", {
            status: 503,
          });
        };
        await deliverPendingEmails(other.id, {
          ...options,
          transport: unavailable,
        });
        const job = await prisma.emailNotification.findFirstOrThrow({
          where: { userId: other.id },
        });
        assert.equal(job.status, "PENDING");
        assert.equal(job.lastError, "PROVIDER_HTTP_503");
        assert.equal(job.attempts, 1);
        assert.ok(
          await prisma.roomMember.findUnique({
            where: { roomId_userId: { roomId: plan.roomId, userId: other.id } },
          }),
        );
        await deliverPendingEmails(other.id, {
          ...options,
          sender: "changed@example.test",
          now: new Date(Date.now() + 120000),
          transport: async (_input, init) => {
            assert.equal(
              new Headers(init?.headers).get("Idempotency-Key"),
              failedCalls[0].key,
            );
            assert.equal(String(init?.body), failedCalls[0].body);
            return new Response(JSON.stringify({ id: "retry-success" }), {
              status: 200,
            });
          },
        });
        assert.equal(
          (
            await prisma.emailNotification.findUniqueOrThrow({
              where: { id: job.id },
            })
          ).status,
          "SENT",
        );
      },
    );
    await t.test(
      "Cancelar y volver a confirmar crea una nueva confirmación; no se envía la cancelada",
      async () => {
        await cancelReservation(reservationId, member);
        await reserve(occurrence.id, member);
        await cancelReservation(reservationId, member);
        const before = sent.length;
        await deliverPendingEmails(member.id, options);
        assert.equal(sent.length, before);
        assert.equal(
          await prisma.emailNotification.count({
            where: { userId: member.id, status: "SKIPPED" },
          }),
          1,
        );
        await reserve(occurrence.id, member);
        await deliverPendingEmails(member.id, options);
        assert.equal(sent.length, before + 1);
      },
    );
    await t.test(
      "No reintenta envíos inciertos fuera de la ventana segura de idempotencia",
      async () => {
        await prisma.emailNotification.updateMany({
          where: { userId: other.id },
          data: {
            status: "SENDING",
            leaseUntil: new Date(0),
            firstAttemptAt: new Date(Date.now() - 24 * 3600000),
          },
        });
        const before = sent.length;
        await deliverPendingEmails(other.id, options);
        assert.equal(sent.length, before);
        assert.equal(
          (
            await prisma.emailNotification.findFirstOrThrow({
              where: { userId: other.id },
            })
          ).lastError,
          "IDEMPOTENCY_WINDOW_EXPIRED",
        );
      },
    );
    await t.test("SMTP envía una vez y no repite una entrega incierta", async () => {
      let calls = 0;
      const smtpTransport = { sendMail: async () => {
        calls++;
        return { accepted: ["test@plot.test"], rejected: [], messageId: "smtp-test", envelope: { from: "", to: [] }, response: "250 OK", pending: [] };
      } };
      const smtpOptions = { sender: "plot@example.test", smtpTransport };
      await prisma.emailNotification.updateMany({ where: { userId: other.id }, data: {
        status: "PENDING", firstAttemptAt: null, attempts: 0, nextAttemptAt: new Date(0),
      } });
      const delivered = await deliverPendingEmails(other.id, smtpOptions);
      assert.equal(delivered.accepted, 1);
      await deliverPendingEmails(other.id, smtpOptions);
      assert.equal(calls, 1);
      await prisma.emailNotification.updateMany({ where: { userId: other.id }, data: {
        status: "PENDING", nextAttemptAt: new Date(0),
      } });
      await deliverPendingEmails(other.id, { ...smtpOptions, smtpTransport: {
        sendMail: async () => { calls++; throw new Error("socket interrupted"); },
      } });
      await deliverPendingEmails(other.id, smtpOptions);
      assert.equal(calls, 2);
      assert.equal((await prisma.emailNotification.findFirstOrThrow({ where: { userId: other.id } })).status, "FAILED");
      await prisma.emailNotification.updateMany({ where: { userId: other.id }, data: {
        status: "SENDING", leaseUntil: new Date(0),
      } });
      await deliverPendingEmails(other.id, smtpOptions);
      assert.equal(calls, 2);
      assert.equal((await prisma.emailNotification.findFirstOrThrow({ where: { userId: other.id } })).lastError, "SMTP_DELIVERY_UNCERTAIN");
    });
    await t.test("Plantilla con datos por decidir y textos escapados", () => {
      const result = eventEmail({
        kind: "PLAN_JOINED",
        fullName: 'Ana " & <',
        title: "Plan\nB",
        url: "https://plot.example/salas/123",
        timeZone: "America/Guayaquil",
      });
      assert.match(result.text, /Por decidir con el grupo/);
      assert.ok(!result.subject.includes("\n"));
      assert.ok(result.html.includes("&quot; &amp; &lt;"));
    });
  } finally {
    await prisma.room.deleteMany({ where: { ownerId: { in: ids } } });
    await prisma.reservation.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  }
});
