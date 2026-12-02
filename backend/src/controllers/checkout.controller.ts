import type { RequestHandler } from "express";
import { z } from "zod";
import { idSchema } from "../validations.js";
import { HttpError } from "../errors.js";
import { config } from "../config.js";
import { prisma } from "../db.js";
import { flushUserEmails } from "../services/email.service.js";
import {
  openCheckout,
  fulfillCheckout,
  stripeClient,
} from "../services/checkout.service.js";

export const createSession: RequestHandler = async (req, res) => {
  const { occurrenceId } = z
    .object({ occurrenceId: idSchema })
    .strict()
    .parse(req.body);
  res.json({ data: { url: await openCheckout(occurrenceId, req.user!) } });
};
export const verifySession: RequestHandler = async (req, res) => {
  const { sessionId } = z
    .object({
      sessionId: z
        .string()
        .regex(/^cs_(test_|live_)?[a-zA-Z0-9]+$/)
        .max(255),
    })
    .strict()
    .parse(req.body);
  const session = await stripeClient().checkout.sessions.retrieve(sessionId);
  const result = await fulfillCheckout(session, req.user!.id);
  await flushUserEmails(result.userId);
  res.json({ data: result });
};
export const webhook: RequestHandler = async (req, res) => {
  if (!config.STRIPE_WEBHOOK_SECRET)
    throw new HttpError(503, "WEBHOOK_UNAVAILABLE", "Webhook sin configurar.");
  const signature = req.headers["stripe-signature"];
  if (typeof signature !== "string")
    throw new HttpError(400, "INVALID_SIGNATURE", "Firma no válida.");
  let event;
  try {
    event = stripeClient().webhooks.constructEvent(
      req.body,
      signature,
      config.STRIPE_WEBHOOK_SECRET,
    );
  } catch {
    throw new HttpError(400, "INVALID_SIGNATURE", "Firma no válida.");
  }
  if (
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded"
  ) {
    const session = event.data.object;
    // Ignore sessions created outside Plot, including historical integrations.
    if (session.metadata?.attemptId && session.payment_status === "paid") {
      const result = await fulfillCheckout(session);
      await flushUserEmails(result.userId);
    }
  } else if (event.type === "checkout.session.expired") {
    await prisma.checkoutAttempt.updateMany({
      where: {
        sessionId: event.data.object.id,
        status: "PENDING",
      },
      data: { status: "EXPIRED" },
    });
  }
  res.json({ received: true });
};
