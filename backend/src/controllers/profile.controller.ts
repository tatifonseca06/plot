import type { RequestHandler } from "express";
import { z } from "zod";
import { atomic } from "../services/transaction.js";
import { prisma } from "../db.js";
import { userFields } from "../middleware/auth.js";
import { HttpError } from "../errors.js";
import { idSchema } from "../validations.js";

export const chooseProfile: RequestHandler = async (req, res) => {
  const { role } = z
    .object({ role: z.enum(["PARTICIPANT", "ORGANIZER"]) })
    .strict()
    .parse(req.body);
  const user = await atomic(async (tx) => {
    const current = await tx.user.findUniqueOrThrow({
      where: { id: req.user!.id },
    });
    if (current.role === "ADMIN")
      throw new HttpError(
        403,
        "ADMIN_PROFILE",
        "Tu perfil de administrador se gestiona en Administración.",
      );
    if (
      current.role === "ORGANIZER" &&
      role === "PARTICIPANT" &&
      (current.onboardingCompletedAt ||
        (await tx.experience.count({
          where: { ownerId: current.id, deletedAt: null, price: { gt: 0 } },
        })))
    )
      throw new HttpError(
        409,
        "PROFILE_ALREADY_ACTIVE",
        "Como organizador ya puedes participar en planes. No necesitas cambiar de perfil.",
      );
    return tx.user.update({
      where: { id: current.id },
      data: {
        role,
        onboardingCompletedAt: current.onboardingCompletedAt ?? new Date(),
      },
      select: userFields,
    });
  });
  res.json({ data: user });
};

export const listUsers: RequestHandler = async (req, res) => {
  const { q, page } = z
    .object({
      q: z.string().trim().max(100).default(""),
      page: z.coerce.number().int().min(1).default(1),
    })
    .parse(req.query);
  const where = q
    ? {
        OR: [
          { fullName: { contains: q, mode: "insensitive" as const } },
          { email: { contains: q, mode: "insensitive" as const } },
        ],
      }
    : {};
  const [items, total] = await Promise.all([
    prisma.user.findMany({
      where,
      select: userFields,
      orderBy: [{ fullName: "asc" }, { id: "asc" }],
      take: 20,
      skip: (page - 1) * 20,
    }),
    prisma.user.count({ where }),
  ]);
  res.json({ data: { items, total, pages: Math.ceil(total / 20) } });
};

export const changeRole: RequestHandler = async (req, res) => {
  const id = idSchema.parse(req.params.id);
  const { role } = z
    .object({ role: z.enum(["PARTICIPANT", "ORGANIZER", "ADMIN"]) })
    .strict()
    .parse(req.body);
  const user = await atomic(async (tx) => {
    const current = await tx.user.findUniqueOrThrow({ where: { id } });
    if (current.role === "ADMIN" && role !== "ADMIN") {
      if (
        id === req.user!.id ||
        (await tx.user.count({ where: { role: "ADMIN" } })) <= 1
      )
        throw new HttpError(
          409,
          "KEEP_ADMIN",
          "No puedes quitarte tu propio acceso ni dejar PLOT sin administradores.",
        );
    }
    if (
      role === "PARTICIPANT" &&
      (await tx.experience.count({
        where: {
          ownerId: id,
          deletedAt: null,
          price: { gt: 0 },
          status: { in: ["PUBLISHED", "PENDING", "DRAFT"] },
        },
      }))
    )
      throw new HttpError(
        409,
        "PAID_PLANS",
        "Esta persona tiene planes de pago activos. Revisa esos planes antes de cambiarla a participante.",
      );
    return tx.user.update({
      where: { id },
      data: { role, onboardingCompletedAt: new Date() },
      select: userFields,
    });
  });
  res.json({ data: user });
};
