import type { RequestHandler } from "express";
import { z } from "zod";
import { prisma } from "../db.js";
import { idSchema } from "../validations.js";
import { atomic } from "../services/transaction.js";

export const createReport: RequestHandler = async (req, res) => {
  const experienceId = idSchema.parse(req.params.id);
  const data = z
    .object({
      reason: z.enum(["INAPPROPRIATE", "SAFETY", "FRAUD", "SPAM", "OTHER"]),
      details: z
        .string()
        .trim()
        .min(10, "Cuéntanos lo ocurrido en al menos 10 caracteres.")
        .max(1000),
    })
    .strict()
    .parse(req.body);
  const report = await atomic(async (tx) => {
    await tx.experience.findFirstOrThrow({
      where: {
        id: experienceId,
        deletedAt: null,
        status: "PUBLISHED",
        OR: [
          { visibility: "PUBLIC" },
          { ownerId: req.user!.id },
          { group: { members: { some: { userId: req.user!.id } } } },
        ],
      },
    });
    return tx.eventReport.upsert({
      where: { experienceId_userId: { experienceId, userId: req.user!.id } },
      create: { ...data, experienceId, userId: req.user!.id },
      update: {},
      select: { id: true, status: true },
    });
  });
  res.status(201).json({ data: report });
};

export const listReports: RequestHandler = async (_req, res) => {
  res.json({
    data: {
      items: await prisma.eventReport.findMany({
        where: { status: "OPEN" },
        orderBy: { createdAt: "asc" },
        take: 100,
        include: {
          experience: { select: { id: true, title: true, deletedAt: true } },
          user: { select: { fullName: true } },
        },
      }),
    },
  });
};

export const resolveReport: RequestHandler = async (req, res) => {
  const { resolution } = z
    .object({ resolution: z.string().trim().min(3).max(500) })
    .strict()
    .parse(req.body);
  res.json({
    data: await prisma.eventReport.update({
      where: { id: idSchema.parse(req.params.id), status: "OPEN" },
      data: { status: "RESOLVED", resolution, resolvedAt: new Date() },
    }),
  });
};
