import { randomUUID } from "node:crypto";
import { config } from "../src/config.js";
import { prisma } from "../src/db.js";
import { createPlan, planSchema } from "../src/services/plan.service.js";
import {
  openCheckout,
  stripeClient,
} from "../src/services/checkout.service.js";

if (
  new URL(config.DATABASE_URL).pathname !== "/plot_test" ||
  !config.STRIPE_SECRET_KEY?.startsWith("sk_test_")
)
  throw new Error(
    "Esta comprobación requiere plot_test y una clave de Stripe de prueba.",
  );
const user = await prisma.user.create({
  data: {
    fullName: "Stripe smoke test",
    email: `${randomUUID()}@plot.test`,
    passwordHash: "unused",
  },
});
const stripe = stripeClient();
let sessionId: string | undefined;
try {
  const event = await createPlan(
    planSchema.parse({
      title: "Prueba técnica Plot (no comprar)",
      schedule: "FIXED",
      visibility: "PUBLIC",
      firstOccurrence: {
        startsAt: new Date(Date.now() + 86400000).toISOString(),
        endsAt: new Date(Date.now() + 90000000).toISOString(),
        location: "Prueba local",
        capacity: 1,
      },
    }),
    user,
  );
  await prisma.experience.update({
    where: { id: event.id },
    data: { price: 1 },
  });
  const occurrence = await prisma.occurrence.findFirstOrThrow({
    where: { experienceId: event.id },
  });
  await openCheckout(occurrence.id, user, stripe);
  const attempt = await prisma.checkoutAttempt.findFirstOrThrow({
    where: { userId: user.id },
  });
  sessionId = attempt.sessionId!;
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  if (
    session.livemode ||
    session.amount_total !== 100 ||
    session.currency !== "usd"
  )
    throw new Error("Checkout inesperado");
  await openCheckout(occurrence.id, user, stripe);
  console.log(
    "STRIPE_TEST_CHECKOUT_OK: sesión creada, importe USD 1.00 e intento reutilizado; sin realizar cobros.",
  );
} catch (error) {
  console.log(
    "STRIPE_TEST_FAILED",
    error instanceof Error ? error.name : "unknown",
  );
  process.exitCode = 1;
} finally {
  if (sessionId) {
    await stripe.checkout.sessions.expire(sessionId);
    console.log("STRIPE_TEST_SESSION_EXPIRED");
  }
  await prisma.checkoutAttempt.deleteMany({ where: { userId: user.id } });
  await prisma.room.deleteMany({ where: { ownerId: user.id } });
  await prisma.user.delete({ where: { id: user.id } });
  await prisma.$disconnect();
}
