import { atomic } from "../services/transaction.js";
import {
  queueConfirmationEmail,
  flushUserEmails,
} from "../services/email.service.js";
import type { RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { idSchema } from "../validations.js";
import { HttpError } from "../errors.js";
import { config } from "../config.js";
import Stripe from "stripe";

function stripeClient() {
  if (!config.STRIPE_SECRET_KEY) {
    throw new HttpError(
      503,
      "PAYMENTS_UNAVAILABLE",
      "Los pagos todavía no están disponibles. Inténtalo más tarde.",
    );
  }
  return new Stripe(config.STRIPE_SECRET_KEY);
}

export const createSession: RequestHandler = async (req, res) => {
  const stripe = stripeClient();
  const { occurrenceId } = z.object({ occurrenceId: idSchema }).parse(req.body);
  const userId = req.user!.id;

  const occurrence = await prisma.occurrence.findUniqueOrThrow({
    where: { id: occurrenceId },
    include: { experience: true },
  });

  if (!occurrence.experience.price || occurrence.experience.price <= 0) {
    throw new HttpError(
      400,
      "FREE_EXPERIENCE",
      "Esta experiencia es gratuita.",
    );
  }
  if (occurrence.status !== "SCHEDULED" || occurrence.startsAt <= new Date()) {
    throw new HttpError(
      409,
      "OCCURRENCE_UNAVAILABLE",
      "Esta fecha no está disponible.",
    );
  }

  const reserved = await prisma.reservation.count({
    where: { occurrenceId, status: "CONFIRMED" },
  });
  if (reserved >= occurrence.capacity) {
    throw new HttpError(409, "NO_CAPACITY", "No hay cupos disponibles.");
  }

  const existing = await prisma.reservation.findUnique({
    where: { userId_occurrenceId: { userId, occurrenceId } },
  });
  if (existing) {
    throw new HttpError(
      409,
      "ALREADY_RESERVED",
      "Ya tienes una reserva para esta fecha.",
    );
  }

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    line_items: [
      {
        price_data: {
          currency: "usd",
          product_data: {
            name: occurrence.experience.title,
            description: occurrence.experience.description.slice(0, 500),
          },
          unit_amount: Math.round(occurrence.experience.price * 100),
        },
        quantity: 1,
      },
    ],
    metadata: { occurrenceId, userId },
    success_url: `${config.FRONTEND_URL}/reservas?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${config.FRONTEND_URL}/catalogo/${occurrence.experience.id}`,
  });

  res.json({ data: { url: session.url } });
};

export const verifySession: RequestHandler = async (req, res) => {
  const stripe = stripeClient();
  const { sessionId } = z
    .object({ sessionId: z.string().min(1) })
    .parse(req.body);
  const userId = req.user!.id;

  const session = await stripe.checkout.sessions.retrieve(sessionId);

  if (session.payment_status !== "paid") {
    throw new HttpError(402, "PAYMENT_REQUIRED", "El pago no fue completado.");
  }

  const occurrenceId = session.metadata?.occurrenceId;
  if (!occurrenceId || session.metadata?.userId !== userId) {
    throw new HttpError(400, "INVALID_SESSION", "Sesión de pago inválida.");
  }

  const reservation = await atomic(async (tx) => {
    const existing = await tx.reservation.findUnique({
      where: { userId_occurrenceId: { userId, occurrenceId } },
    });
    if (existing) return existing;
    const created = await tx.reservation.create({
      data: { userId, occurrenceId, stripeSessionId: sessionId },
    });
    await queueConfirmationEmail(tx, created.id);
    return created;
  });
  await flushUserEmails(userId);
  res.json({ data: { reservationId: reservation.id } });
};
