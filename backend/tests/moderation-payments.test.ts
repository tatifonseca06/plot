import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import Stripe from "stripe";
import { app } from "../src/app.js";
import { prisma } from "../src/db.js";
import { config } from "../src/config.js";
import { createSession } from "../src/middleware/auth.js";
import { createPlan, planSchema } from "../src/services/plan.service.js";
import {
  prepareCheckout,
  openCheckout,
  fulfillCheckout,
} from "../src/services/checkout.service.js";
import {
  reserve,
  cancelReservation,
} from "../src/services/reservation.service.js";

if (new URL(process.env.DATABASE_URL!).pathname !== "/plot_test")
  throw new Error("Solo plot_test");
config.STRIPE_SECRET_KEY = "sk_test_mock";
config.STRIPE_WEBHOOK_SECRET = "whsec_mock";

test("Moderación, reportes y pagos: recorrido completo", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  const users = await Promise.all(
    (["ORGANIZER", "ADMIN", "PARTICIPANT", "PARTICIPANT"] as const).map(
      (role) =>
        prisma.user.create({
          data: {
            fullName: role,
            email: `${randomUUID()}@plot.test`,
            passwordHash: "unused",
            role,
          },
        }),
    ),
  );
  const cookies = await Promise.all(
    users.map(async (u) => `plot_session=${await createSession(u.id)}`),
  );
  async function request(
    path: string,
    method = "GET",
    body?: unknown,
    who?: number,
  ) {
    const response = await fetch(base + path, {
      method,
      headers: {
        Origin: config.FRONTEND_URL,
        ...(who === undefined ? {} : { Cookie: cookies[who] }),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return {
      status: response.status,
      data: response.status === 204 ? null : await response.json(),
    };
  }
  async function plan(price = 0, capacity = 4, visibility = "PUBLIC") {
    const p = await createPlan(
      planSchema.parse({
        title: "Evento para probar moderación",
        description: "Una actividad comunitaria de prueba.",
        visibility,
        schedule: "FIXED",
        firstOccurrence: {
          startsAt: new Date(Date.now() + 86400000).toISOString(),
          endsAt: new Date(Date.now() + 90000000).toISOString(),
          location: "Parque central",
          capacity,
        },
      }),
      users[0],
    );
    await prisma.experience.update({ where: { id: p.id }, data: { price } });
    const o = await prisma.occurrence.findFirstOrThrow({
      where: { experienceId: p.id },
    });
    return { p, o };
  }
  function paid(
    a: Awaited<ReturnType<typeof prepareCheckout>>,
    overrides: Record<string, unknown> = {},
  ) {
    return {
      id: `cs_test_${a.id.replaceAll("-", "")}`,
      mode: "payment",
      payment_status: "paid",
      amount_total: a.amount,
      currency: "usd",
      payment_intent: "pi_test",
      metadata: {
        attemptId: a.id,
        userId: a.userId,
        occurrenceId: a.occurrenceId,
      },
      ...overrides,
    } as unknown as Stripe.Checkout.Session;
  }
  try {
    await t.test(
      "Reportar exige sesión y acceso; no duplica ni permite moderar a un participante",
      async () => {
        const { p } = await plan();
        const body = {
          reason: "SAFETY",
          details: "El lugar anunciado presenta un riesgo.",
        };
        assert.equal(
          (await request(`/experiences/${p.id}/reports`, "POST", body)).status,
          401,
        );
        assert.equal(
          (
            await request(
              `/experiences/${p.id}/reports`,
              "POST",
              { ...body, reason: "inventado" },
              2,
            )
          ).status,
          400,
        );
        const r = await request(
          `/experiences/${p.id}/reports`,
          "POST",
          body,
          2,
        );
        assert.equal(r.status, 201);
        assert.equal(
          (await request(`/experiences/${p.id}/reports`, "POST", body, 2)).data
            .data.id,
          r.data.data.id,
        );
        assert.equal(
          (await request("/admin/reports", "GET", undefined, 2)).status,
          403,
        );
        assert.equal(
          (
            await request(
              `/admin/reports/${r.data.data.id}`,
              "PATCH",
              { resolution: "Revisado" },
              2,
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await request("/admin/reports", "GET", undefined, 1)
          ).data.data.items.some(
            (x: { id: string }) => x.id === r.data.data.id,
          ),
          true,
        );
        assert.equal(
          (
            await request(
              `/admin/reports/${r.data.data.id}`,
              "PATCH",
              { resolution: "Contenido revisado, sin infracción." },
              1,
            )
          ).status,
          200,
        );
        const privatePlan = await plan(0, 2, "PRIVATE");
        assert.equal(
          (
            await request(
              `/experiences/${privatePlan.p.id}/reports`,
              "POST",
              body,
              2,
            )
          ).status,
          404,
        );
      },
    );
    await t.test(
      "Administrador elimina fechas con propuestas y reservas conservando el historial",
      async () => {
        const { p, o } = await plan();
        const r = await reserve(o.id, users[2]);
        const room = await prisma.room.findUniqueOrThrow({
          where: { experienceId: p.id },
        });
        const report = await request(
          `/experiences/${p.id}/reports`,
          "POST",
          {
            reason: "SPAM",
            details: "Este evento contiene publicidad engañosa.",
          },
          2,
        );
        assert.equal(
          (await request(`/admin/experiences/${p.id}`, "DELETE", undefined, 2))
            .status,
          403,
        );
        assert.equal(
          (await request(`/admin/experiences/${p.id}`, "DELETE", undefined, 1))
            .status,
          204,
        );
        assert.equal(
          (await request(`/admin/experiences/${p.id}`, "DELETE", undefined, 1))
            .status,
          204,
        );
        assert.ok(
          (await prisma.experience.findUniqueOrThrow({ where: { id: p.id } }))
            .deletedAt,
        );
        assert.equal(
          (await prisma.reservation.findUniqueOrThrow({ where: { id: r.id } }))
            .status,
          "CANCELLED",
        );
        assert.equal(
          (
            await prisma.eventReport.findUniqueOrThrow({
              where: { id: report.data.data.id },
            })
          ).status,
          "RESOLVED",
        );
        assert.equal((await request(`/catalog/${p.id}`)).status, 404);
        assert.equal(
          (await request(`/rooms/${room.id}`, "GET", undefined, 2)).status,
          404,
        );
        assert.equal(
          (await request(`/manage/${p.id}/submit`, "POST", undefined, 0))
            .status,
          404,
        );
        assert.equal(
          (await request("/rooms/join", "POST", { code: room.code }, 2)).status,
          404,
        );
        assert.equal(
          (
            await request("/admin/experiences", "GET", undefined, 1)
          ).data.data.items.some((e: { id: string }) => e.id === p.id),
          false,
        );
      },
    );
    await t.test(
      "Edición administrativa conserva precio y publicación con propietarios de la comunidad",
      async () => {
        const { p } = await plan(8);
        const response = await request(
          `/admin/experiences/${p.id}`,
          "PUT",
          {
            title: "Título actualizado",
            category: "Entre amigos",
            subcategoryId: "10000000-0000-4000-8000-000000000010",
            description: "Plan actualizado por administración",
            ownerId: users[2].id,
          },
          1,
        );
        assert.equal(response.status, 200);
        assert.equal(response.data.data.price, 8);
        assert.equal(response.data.data.status, "PUBLISHED");
        const room = await prisma.room.findUniqueOrThrow({
          where: { experienceId: p.id },
        });
        assert.equal(room.ownerId, users[2].id);
        assert.equal(room.name, "Título actualizado");
      },
    );
    await t.test(
      "Stripe rechaza pagos privados, retirados y reservas gratuitas de eventos de pago",
      async () => {
        const { p, o } = await plan(5, 2, "PRIVATE");
        await assert.rejects(prepareCheckout(o.id, users[2]), {
          code: "NOT_FOUND",
        });
        await assert.rejects(reserve(o.id, users[0]), {
          code: "PAYMENT_REQUIRED",
        });
        await prisma.experience.update({
          where: { id: p.id },
          data: { status: "ARCHIVED" },
        });
        await assert.rejects(prepareCheckout(o.id, users[0]), {
          code: "UNAVAILABLE",
        });
      },
    );
    await t.test(
      "Dos pagos concurrentes no ocupan el último cupo a la vez",
      async () => {
        const { o } = await plan(5, 1);
        const results = await Promise.allSettled([
          prepareCheckout(o.id, users[2]),
          prepareCheckout(o.id, users[3]),
        ]);
        assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
        assert.equal(
          await prisma.checkoutAttempt.count({ where: { occurrenceId: o.id } }),
          1,
        );
      },
    );
    await t.test(
      "Crear Checkout es idempotente y conserva el precio del servidor",
      async () => {
        const { o } = await plan(7.25);
        let calls = 0;
        let key = "";
        const gateway = {
          checkout: {
            sessions: {
              create: async (
                params: Stripe.Checkout.SessionCreateParams,
                options: Stripe.RequestOptions,
              ) => {
                calls++;
                key = options.idempotencyKey!;
                assert.equal(
                  params.line_items?.[0].price_data?.unit_amount,
                  725,
                );
                assert.deepEqual(params.allowed_payment_method_types, ["card"]);
                return {
                  id: `cs_test_${randomUUID().replaceAll("-", "")}`,
                  url: "https://checkout.stripe.com/test",
                  status: "open",
                };
              },
              retrieve: async () => ({
                status: "open",
                url: "https://checkout.stripe.com/test",
              }),
            },
          },
        } as unknown as Stripe;
        assert.equal(
          await openCheckout(o.id, users[2], gateway),
          "https://checkout.stripe.com/test",
        );
        assert.equal(
          await openCheckout(o.id, users[2], gateway),
          "https://checkout.stripe.com/test",
        );
        assert.equal(calls, 1);
        assert.match(key, /^plot-checkout-/);
      },
    );
    await t.test(
      "Pago verificado crea grupo, cupo y correos una sola vez; cancelar permite volver a pagar",
      async () => {
        const { p, o } = await plan(5);
        const a = await prepareCheckout(o.id, users[2]);
        const session = paid(a);
        await assert.rejects(fulfillCheckout(session, users[3].id), {
          code: "INVALID_SESSION",
        });
        await assert.rejects(
          fulfillCheckout(paid(a, { amount_total: 1 }), users[2].id),
          { code: "INVALID_SESSION" },
        );
        await assert.rejects(
          fulfillCheckout(paid(a, { payment_status: "unpaid" }), users[2].id),
          { code: "PAYMENT_REQUIRED" },
        );
        const results = await Promise.all([
          fulfillCheckout(session, users[2].id),
          fulfillCheckout(session, users[2].id),
        ]);
        assert.equal(results[0].reservationId, results[1].reservationId);
        assert.equal(
          await prisma.reservation.count({ where: { occurrenceId: o.id } }),
          1,
        );
        assert.equal(
          await prisma.emailNotification.count({
            where: { experienceId: p.id, userId: users[2].id },
          }),
          2,
        );
        await cancelReservation(results[0].reservationId!, users[2]);
        const b = await prepareCheckout(o.id, users[2]);
        assert.notEqual(a.id, b.id);
        const rebooked = await fulfillCheckout(paid(b), users[2].id);
        assert.equal(rebooked.reservationId, results[0].reservationId);
        assert.equal(
          (await fulfillCheckout(session, users[2].id)).status,
          "CANCELLED",
        );
        assert.equal(
          (
            await prisma.reservation.findUniqueOrThrow({
              where: { id: rebooked.reservationId! },
            })
          ).confirmationVersion,
          2,
        );
      },
    );
    await t.test(
      "Un pago tardío no desplaza otro cupo ya retenido",
      async () => {
        const { o } = await plan(5, 1);
        const first = await prepareCheckout(o.id, users[2]);
        await prisma.checkoutAttempt.update({
          where: { id: first.id },
          data: { expiresAt: new Date(0) },
        });
        await prepareCheckout(o.id, users[3]);
        assert.equal(
          (await fulfillCheckout(paid(first), users[2].id)).status,
          "REFUND_REQUIRED",
        );
        assert.equal(
          await prisma.reservation.count({ where: { occurrenceId: o.id } }),
          0,
        );
      },
    );
    await t.test(
      "Eliminar durante un pago no confirma cupo y deja el cobro en revisión",
      async () => {
        const { p, o } = await plan(5);
        const a = await prepareCheckout(o.id, users[2]);
        await request(`/admin/experiences/${p.id}`, "DELETE", undefined, 1);
        const result = await fulfillCheckout(paid(a), users[2].id);
        assert.equal(result.status, "REFUND_REQUIRED");
        assert.equal(
          await prisma.reservation.count({ where: { occurrenceId: o.id } }),
          0,
        );
        assert.equal(
          (
            await request("/admin/payments/review", "GET", undefined, 1)
          ).data.data.checkouts.some((x: { id: string }) => x.id === a.id),
          true,
        );
      },
    );
    await t.test(
      "Webhook verifica firma sin Origin y confirma aunque no vuelva el navegador",
      async () => {
        const { o } = await plan(5);
        const a = await prepareCheckout(o.id, users[3]);
        const session = paid(a);
        const payload = JSON.stringify({
          id: "evt_test",
          type: "checkout.session.completed",
          data: { object: session },
        });
        const stripe = new Stripe("sk_test_mock");
        const signature = stripe.webhooks.generateTestHeaderString({
          payload,
          secret: config.STRIPE_WEBHOOK_SECRET!,
        });
        assert.equal(
          (
            await fetch(base + "/checkout/webhook", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: payload,
            })
          ).status,
          400,
        );
        for (let n = 0; n < 2; n++)
          assert.equal(
            (
              await fetch(base + "/checkout/webhook", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "stripe-signature": signature,
                },
                body: payload,
              })
            ).status,
            200,
          );
        assert.equal(
          await prisma.reservation.count({ where: { occurrenceId: o.id } }),
          1,
        );
      },
    );
  } finally {
    const ids = users.map((u) => u.id);
    await prisma.checkoutAttempt.deleteMany({ where: { userId: { in: ids } } });
    await prisma.room.deleteMany({ where: { ownerId: { in: ids } } });
    await prisma.reservation.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.$disconnect();
  }
});
