import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { app } from "../src/app.js";
import { prisma } from "../src/db.js";
import { config } from "../src/config.js";
import { createSession } from "../src/middleware/auth.js";

if (new URL(process.env.DATABASE_URL!).pathname !== "/plot_test")
  throw new Error("Solo plot_test");

test("Perfiles, permisos y creación unificada de planes", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
  const users = await Promise.all(
    (["PARTICIPANT", "ORGANIZER", "ADMIN", "PARTICIPANT"] as const).map(
      (role) =>
        prisma.user.create({
          data: {
            fullName: `Perfil ${role}`,
            email: `${randomUUID()}@plot.test`,
            passwordHash: "unused",
            role,
          },
        }),
    ),
  );
  const ids = users.map((u) => u.id);
  const cookies = await Promise.all(
    ids.map(async (id) => `plot_session=${await createSession(id)}`),
  );
  async function req(
    path: string,
    method = "GET",
    body?: unknown,
    who?: number,
  ) {
    const r = await fetch(base + path, {
      method,
      headers: {
        Origin: config.FRONTEND_URL,
        ...(who === undefined ? {} : { Cookie: cookies[who] }),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, data: r.status === 204 ? null : await r.json() };
  }
  const input = {
    title: "Una tarde con la comunidad",
    description: "Paseo con amigos y actividades para todos.",
    visibility: "PRIVATE",
    schedule: "FIXED",
    firstOccurrence: {
      startsAt: new Date(Date.now() + 86400000).toISOString(),
      endsAt: new Date(Date.now() + 90000000).toISOString(),
      location: "Plaza principal",
      capacity: 12,
    },
  };
  const edit = {
    title: "Plan actualizado",
    description: "Los detalles del encuentro.",
    category: "Entre amigos",
    subcategoryId: "10000000-0000-4000-8000-000000000010",
  };
  try {
    await t.test(
      "Una nueva cuenta empieza como participante y pendiente de bienvenida",
      async () => {
        const r = await req("/auth/register", "POST", {
          fullName: "Cuenta nueva",
          email: `${randomUUID()}@plot.test`,
          password: "Password123!",
          confirmPassword: "Password123!",
        });
        assert.equal(r.status, 201);
        ids.push(r.data.data.id);
        assert.equal(r.data.data.role, "PARTICIPANT");
        assert.equal(r.data.data.onboardingCompletedAt, null);
      },
    );
    await t.test(
      "Selección inicial persistente, protegida y sin autoasignación de administrador",
      async () => {
        assert.equal(
          (await req("/auth/profile", "PATCH", { role: "ORGANIZER" })).status,
          401,
        );
        assert.equal(
          (await req("/auth/profile", "PATCH", { role: "ADMIN" }, 0)).status,
          400,
        );
        assert.equal(
          (
            await req(
              "/auth/profile",
              "PATCH",
              { role: "ORGANIZER", userId: users[2].id },
              0,
            )
          ).status,
          400,
        );
        const selected = await req(
          "/auth/profile",
          "PATCH",
          { role: "PARTICIPANT" },
          0,
        );
        assert.equal(selected.status, 200);
        assert.ok(selected.data.data.onboardingCompletedAt);
        const repeated = await req(
          "/auth/profile",
          "PATCH",
          { role: "PARTICIPANT" },
          0,
        );
        assert.equal(
          repeated.data.data.onboardingCompletedAt,
          selected.data.data.onboardingCompletedAt,
        );
        assert.equal(
          (await req("/auth/me", "GET", undefined, 0)).data.data.role,
          "PARTICIPANT",
        );
      },
    );
    await t.test(
      "Participante crea planes gratuitos públicos y privados, pero no establece un precio",
      async () => {
        for (const visibility of ["PUBLIC", "PRIVATE"])
          assert.equal(
            (
              await req(
                "/plans",
                "POST",
                { ...input, visibility, price: null },
                0,
              )
            ).status,
            201,
          );
        assert.equal(
          (await req("/plans", "POST", { ...input, price: 5 }, 0)).status,
          403,
        );
        assert.equal(
          (await req("/experiences", "POST", { ...edit, price: 5 }, 0)).status,
          403,
        );
        const free = await req("/plans", "POST", input, 0);
        assert.equal(
          (
            await req(
              `/experiences/${free.data.data.id}`,
              "PUT",
              { ...edit, price: 5 },
              0,
            )
          ).status,
          403,
        );
      },
    );
    await t.test(
      "Organizador y administrador fijan precio al crear; un plan de pago requiere fecha",
      async () => {
        for (const who of [1, 2]) {
          const created = await req(
            "/plans",
            "POST",
            {
              ...input,
              price: 7.25,
              visibility: who === 1 ? "PUBLIC" : "PRIVATE",
            },
            who,
          );
          assert.equal(created.status, 201);
          assert.equal(created.data.data.price, 7.25);
          assert.equal(created.data.data.status, "PUBLISHED");
          assert.equal(
            (
              await prisma.room.findUniqueOrThrow({
                where: { id: created.data.data.roomId },
              })
            ).closed,
            true,
          );
        }
        assert.equal(
          (
            await req(
              "/plans",
              "POST",
              { title: "Sin fecha", price: 5, schedule: "TOGETHER" },
              1,
            )
          ).status,
          400,
        );
        const together = await req(
          "/plans",
          "POST",
          { title: "Decidimos juntos", schedule: "TOGETHER" },
          1,
        );
        assert.equal(together.status, 201);
        assert.equal(
          (
            await req(
              `/experiences/${together.data.data.id}`,
              "PUT",
              { ...edit, price: 5 },
              1,
            )
          ).status,
          409,
        );
      },
    );
    await t.test(
      "Editar conserva grupo y permite al administrador modificar planes ajenos",
      async () => {
        const plan = await req("/plans", "POST", input, 1);
        assert.equal(
          (await req(`/experiences/${plan.data.data.id}`, "PUT", edit, 0))
            .status,
          404,
        );
        const updated = await req(
          `/experiences/${plan.data.data.id}`,
          "PUT",
          { ...edit, visibility: "PUBLIC", price: 4 },
          2,
        );
        assert.equal(updated.status, 200);
        assert.equal(updated.data.data.visibility, "PUBLIC");
        assert.equal(updated.data.data.price, 4);
        const room = await prisma.room.findUniqueOrThrow({
          where: { id: plan.data.data.roomId },
        });
        assert.equal(room.name, edit.title);
        assert.equal(room.ownerId, users[1].id);
      },
    );
    await t.test(
      "No cambia el precio de un plan que ya tiene personas confirmadas",
      async () => {
        const plan = await req(
          "/plans",
          "POST",
          { ...input, visibility: "PUBLIC" },
          1,
        );
        const occurrence = await prisma.occurrence.findFirstOrThrow({
          where: { experienceId: plan.data.data.id },
        });
        assert.equal(
          (
            await req(
              `/occurrences/${occurrence.id}/reservations`,
              "POST",
              undefined,
              0,
            )
          ).status,
          201,
        );
        assert.equal(
          (
            await req(
              `/experiences/${plan.data.data.id}`,
              "PUT",
              { ...edit, price: 6 },
              1,
            )
          ).status,
          409,
        );
        assert.equal(
          (
            await req(
              `/admin/experiences/${plan.data.data.id}`,
              "PUT",
              { ...edit, price: 9, ownerId: users[1].id },
              2,
            )
          ).status,
          409,
        );
        assert.equal(
          (
            await req(
              `/experiences/${plan.data.data.id}`,
              "PUT",
              { ...edit, price: null },
              1,
            )
          ).status,
          200,
        );
      },
    );
    await t.test(
      "Activar organizador conserva cuenta y habilita nuevos planes de pago",
      async () => {
        const before = await prisma.experience.count({
          where: { ownerId: users[0].id },
        });
        const result = await req(
          "/auth/profile",
          "PATCH",
          { role: "ORGANIZER" },
          0,
        );
        assert.equal(result.status, 200);
        assert.equal(result.data.data.id, users[0].id);
        assert.equal(
          await prisma.experience.count({ where: { ownerId: users[0].id } }),
          before,
        );
        assert.equal(
          (await req("/plans", "POST", { ...input, price: 3 }, 0)).status,
          201,
        );
        assert.equal(
          (await req("/auth/profile", "PATCH", { role: "PARTICIPANT" }, 0))
            .status,
          409,
        );
      },
    );
    await t.test(
      "Solo administración gestiona roles y no puede quitar su propio acceso",
      async () => {
        assert.equal(
          (await req("/admin/users", "GET", undefined, 0)).status,
          403,
        );
        assert.equal(
          (
            await req(
              `/admin/users/${users[3].id}/role`,
              "PATCH",
              { role: "ADMIN" },
              0,
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await req(
              `/admin/users/${users[2].id}/role`,
              "PATCH",
              { role: "PARTICIPANT" },
              2,
            )
          ).status,
          409,
        );
        assert.equal(
          (
            await req(
              `/admin/users/${users[0].id}/role`,
              "PATCH",
              { role: "PARTICIPANT" },
              2,
            )
          ).status,
          409,
        );
        const promoted = await req(
          `/admin/users/${users[3].id}/role`,
          "PATCH",
          { role: "ORGANIZER" },
          2,
        );
        assert.equal(promoted.status, 200);
        assert.equal(promoted.data.data.role, "ORGANIZER");
        assert.equal(
          (await req("/admin/users", "GET", undefined, 2)).status,
          200,
        );
        assert.equal(
          (await req("/auth/profile", "PATCH", { role: "PARTICIPANT" }, 2))
            .status,
          403,
        );
      },
    );
  } finally {
    await prisma.checkoutAttempt.deleteMany({ where: { userId: { in: ids } } });
    await prisma.room.deleteMany({ where: { ownerId: { in: ids } } });
    await prisma.reservation.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.$disconnect();
  }
});
