import Stripe from "stripe";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { HttpError } from "../errors.js";
import { atomic, type Actor } from "./transaction.js";
import { reserveInTransaction } from "./reservation.service.js";

export function stripeClient() {
  if (!config.STRIPE_SECRET_KEY)
    throw new HttpError(
      503,
      "PAYMENTS_UNAVAILABLE",
      "Los pagos todavía no están disponibles.",
    );
  return new Stripe(config.STRIPE_SECRET_KEY);
}

// Reserve a temporary seat before opening Stripe; concurrent checkouts share the capacity check.
export async function prepareCheckout(occurrenceId: string, user: Actor) {
  return atomic(async (tx) => {
    const o = await tx.occurrence.findUniqueOrThrow({
      where: { id: occurrenceId },
      include: {
        experience: {
          include: {
            group: {
              include: {
                selectedProposal: true,
                members: { where: { userId: user.id } },
              },
            },
          },
        },
      },
    });
    const e = o.experience;
    if (
      e.visibility === "PRIVATE" &&
      e.ownerId !== user.id &&
      !e.group?.members.length
    )
      throw new HttpError(404, "NOT_FOUND", "Plan no encontrado.");
    if (
      e.deletedAt ||
      e.status !== "PUBLISHED" ||
      o.status !== "SCHEDULED" ||
      o.startsAt <= new Date()
    )
      throw new HttpError(409, "UNAVAILABLE", "Esta fecha ya no admite pagos.");
    if (
      e.group &&
      (!e.group.closed || e.group.selectedProposal?.occurrenceId !== o.id)
    )
      throw new HttpError(
        409,
        "UNDECIDED",
        "Primero elijan la fecha del grupo.",
      );
    const amount = Math.round((e.price ?? 0) * 100);
    if (amount < 50)
      throw new HttpError(
        400,
        "INVALID_PRICE",
        "El pago mínimo es $0.50. Para un evento gratuito, reserva directamente.",
      );
    const existing = await tx.reservation.findUnique({
      where: { userId_occurrenceId: { userId: user.id, occurrenceId } },
    });
    if (existing?.status === "CONFIRMED")
      throw new HttpError(
        409,
        "ALREADY_RESERVED",
        "Ya tienes un cupo confirmado.",
      );
    const pending = await tx.checkoutAttempt.findFirst({
      where: {
        userId: user.id,
        occurrenceId,
        status: "PENDING",
        expiresAt: { gt: new Date() },
      },
    });
    if (pending) return pending;
    const occupied = await tx.reservation.count({
      where: { occurrenceId, status: "CONFIRMED" },
    });
    const held = await tx.checkoutAttempt.count({
      where: { occurrenceId, status: "PENDING", expiresAt: { gt: new Date() } },
    });
    if (occupied + held >= o.capacity)
      throw new HttpError(
        409,
        "FULL",
        "Los cupos están ocupados o en proceso de pago. Inténtalo más tarde.",
      );
    return tx.checkoutAttempt.create({
      data: {
        userId: user.id,
        occurrenceId,
        amount,
        title: e.title,
        expiresAt: new Date(Math.floor(Date.now() / 1000) * 1000 + 31 * 60000),
      },
    });
  });
}

export async function openCheckout(
  occurrenceId: string,
  user: Actor,
  stripe = stripeClient(),
) {
  const attempt = await prepareCheckout(occurrenceId, user);
  if (attempt.sessionId) {
    const session = await stripe.checkout.sessions.retrieve(attempt.sessionId);
    if (session.status === "open" && session.url) return session.url;
    throw new HttpError(
      409,
      "CHECKOUT_CLOSED",
      "Este pago ya terminó. Revisa Mis reservas o vuelve a intentarlo cuando expire.",
    );
  }
  // Keep the hold on uncertain network failures; the same attempt reuses Stripe's idempotency key.
  const session = await stripe.checkout.sessions.create(
    {
      mode: "payment",
      allowed_payment_method_types: ["card"],
      line_items: [
        {
          price_data: {
            currency: "usd",
            product_data: { name: attempt.title },
            unit_amount: attempt.amount,
          },
          quantity: 1,
        },
      ],
      metadata: { attemptId: attempt.id, occurrenceId, userId: user.id },
      expires_at: Math.floor(attempt.expiresAt.getTime() / 1000),
      success_url: `${config.FRONTEND_URL}/reservas?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${config.FRONTEND_URL}/reservas?payment_cancelled=1`,
    },
    { idempotencyKey: `plot-checkout-${attempt.id}` },
  );
  await prisma.checkoutAttempt.update({
    where: { id: attempt.id },
    data: { sessionId: session.id },
  });
  if (!session.url)
    throw new HttpError(
      502,
      "CHECKOUT_UNAVAILABLE",
      "No se pudo abrir el pago.",
    );
  return session.url;
}

// Both the signed webhook and the authenticated return page use this exact path.
export async function fulfillCheckout(
  session: Stripe.Checkout.Session,
  actorId?: string,
) {
  if (actorId && session.metadata?.userId !== actorId)
    throw new HttpError(
      403,
      "INVALID_SESSION",
      "Este pago pertenece a otra cuenta.",
    );
  if (session.payment_status !== "paid" || session.mode !== "payment")
    throw new HttpError(
      402,
      "PAYMENT_REQUIRED",
      "El pago aún no fue completado.",
    );
  const attemptId = session.metadata?.attemptId;
  if (!attemptId)
    throw new HttpError(
      400,
      "LEGACY_CHECKOUT",
      "Este pago requiere revisión del administrador. Conserva la referencia de Stripe.",
    );
  return atomic(async (tx) => {
    const a = await tx.checkoutAttempt.findUniqueOrThrow({
      where: { id: attemptId },
    });
    if (
      (a.sessionId && a.sessionId !== session.id) ||
      a.userId !== session.metadata?.userId ||
      a.occurrenceId !== session.metadata?.occurrenceId ||
      session.amount_total !== a.amount ||
      session.currency !== "usd"
    )
      throw new HttpError(
        400,
        "INVALID_SESSION",
        "Los datos del pago no coinciden con la reserva.",
      );
    if (a.status === "COMPLETED") {
      const reservation = a.reservationId
        ? await tx.reservation.findUnique({ where: { id: a.reservationId } })
        : null;
      return {
        reservationId: a.reservationId,
        userId: a.userId,
        status: reservation?.status === "CONFIRMED" ? "COMPLETED" : "CANCELLED",
      };
    }
    if (a.status === "CANCELLED")
      return {
        reservationId: a.reservationId,
        userId: a.userId,
        status: "CANCELLED",
      };
    if (a.status === "REFUND_REQUIRED")
      return { reservationId: null, userId: a.userId, status: a.status };
    const user = await tx.user.findUniqueOrThrow({ where: { id: a.userId } });
    const intent =
      typeof session.payment_intent === "string"
        ? session.payment_intent
        : session.payment_intent?.id;
    const paymentData = { sessionId: session.id, paymentIntentId: intent };
    const existing = await tx.reservation.findUnique({
      where: {
        userId_occurrenceId: { userId: user.id, occurrenceId: a.occurrenceId },
      },
    });
    // A second, distinct successful payment must never be attached to an existing seat.
    let unavailable =
      existing?.status === "CONFIRMED" &&
      existing.stripeSessionId !== session.id;
    let reservation;
    if (!unavailable) {
      try {
        reservation = await reserveInTransaction(tx, a.occurrenceId, user, {
          sessionId: session.id,
          attemptId: a.id,
        });
      } catch (error) {
        if (
          !(error instanceof HttpError) ||
          !["NOT_FOUND", "UNDECIDED", "UNAVAILABLE", "FULL"].includes(
            error.code,
          )
        )
          throw error;
        unavailable = true;
      }
    }
    if (unavailable || !reservation) {
      await tx.checkoutAttempt.update({
        where: { id: a.id },
        data: { ...paymentData, status: "REFUND_REQUIRED" },
      });
      return {
        reservationId: null,
        userId: a.userId,
        status: "REFUND_REQUIRED",
      };
    }
    await tx.checkoutAttempt.update({
      where: { id: a.id },
      data: {
        ...paymentData,
        status: "COMPLETED",
        reservationId: reservation.id,
      },
    });
    return {
      reservationId: reservation.id,
      userId: a.userId,
      status: "COMPLETED",
    };
  });
}
