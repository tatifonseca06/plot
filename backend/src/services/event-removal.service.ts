import { atomic, assertManager, type Actor } from "./transaction.js";

// Keep the audit trail, reservations and Stripe references; remove public access.
export async function removeEvent(id: string, actor: Actor) {
  return atomic(async (tx) => {
    const event = await tx.experience.findUniqueOrThrow({ where: { id } });
    assertManager(event.ownerId, actor);
    if (event.deletedAt) return;
    const now = new Date();
    await tx.experience.update({
      where: { id },
      data: {
        deletedAt: now,
        status: "ARCHIVED",
        moderationNote: "Evento eliminado.",
      },
    });
    await tx.checkoutAttempt.updateMany({
      where: {
        occurrence: {
          experienceId: id,
          status: "SCHEDULED",
          startsAt: { gt: now },
        },
        status: "COMPLETED",
      },
      data: { status: "CANCELLED" },
    });
    await tx.reservation.updateMany({
      where: {
        occurrence: {
          experienceId: id,
          status: "SCHEDULED",
          startsAt: { gt: now },
        },
        status: "CONFIRMED",
      },
      data: { status: "CANCELLED" },
    });
    await tx.occurrence.updateMany({
      where: {
        experienceId: id,
        status: "SCHEDULED",
        startsAt: { gt: now },
      },
      data: { status: "CANCELLED" },
    });
    await tx.room.updateMany({
      where: { experienceId: id },
      data: { closed: true },
    });
    await tx.emailNotification.updateMany({
      where: {
        experienceId: id,
        status: "PENDING",
      },
      data: { status: "SKIPPED", lastError: "EVENT_REMOVED" },
    });
    await tx.eventReport.updateMany({
      where: { experienceId: id, status: "OPEN" },
      data: {
        status: "RESOLVED",
        resolution: "El evento fue eliminado.",
        resolvedAt: now,
      },
    });
  });
}
