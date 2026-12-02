import type { Prisma } from "../generated/prisma/client.js";
import { HttpError } from "../errors.js";
import type { Actor } from "./transaction.js";

export function assertPricePermission(actor: Actor, price?: number | null) {
  if ((price ?? 0) > 0 && actor.role === "PARTICIPANT")
    throw new HttpError(
      403,
      "ORGANIZER_REQUIRED",
      "Activa tu perfil de organizador para ofrecer planes de pago. Como participante puedes crear planes gratuitos.",
    );
}

export async function assertPriceChange(
  tx: Prisma.TransactionClient,
  id: string,
  previous: number | null,
  price: number | null,
) {
  if (price === previous) return;
  const occupied = await tx.reservation.count({
    where: { occurrence: { experienceId: id }, status: "CONFIRMED" },
  });
  const paying = await tx.checkoutAttempt.count({
    where: {
      occurrence: { experienceId: id },
      status: "PENDING",
      expiresAt: { gt: new Date() },
    },
  });
  if (occupied || paying)
    throw new HttpError(
      409,
      "PRICE_LOCKED",
      "No puedes cambiar el precio mientras haya reservas confirmadas o pagos en curso.",
    );
  if ((price ?? 0) <= 0) return;
  const group = await tx.room.findUnique({
    where: { experienceId: id },
    include: { selectedProposal: { include: { occurrence: true } } },
  });
  const selected = group?.selectedProposal?.occurrence;
  const future = group
    ? group.closed &&
      selected &&
      selected.status === "SCHEDULED" &&
      selected.startsAt > new Date()
    : await tx.occurrence.count({
        where: {
          experienceId: id,
          status: "SCHEDULED",
          startsAt: { gt: new Date() },
        },
      });
  if (!future)
    throw new HttpError(
      409,
      "DATE_REQUIRED",
      "Define primero una fecha, lugar y cupos para ofrecer este plan de pago.",
    );
}
