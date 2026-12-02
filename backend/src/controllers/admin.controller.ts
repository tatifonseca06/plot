import { assertPriceChange } from "../services/roles.service.js";
import { atomic } from "../services/transaction.js";
import { removeEvent } from "../services/event-removal.service.js";
import { validateSubcategory } from "./category.controller.js";
import type { RequestHandler } from "express";
import { prisma } from "../db.js";
import { HttpError } from "../errors.js";
import { adminExperienceSchema, idSchema } from "../validations.js";

export const listOrganizers: RequestHandler = async (_request, response) => {
  const organizers = await prisma.user.findMany({
    select: { id: true, fullName: true, email: true },
    orderBy: { fullName: "asc" },
  });
  response.json({ data: { items: organizers } });
};

export const listExperiences: RequestHandler = async (_request, response) => {
  const items = await prisma.experience.findMany({
    where: { deletedAt: null },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    include: {
      owner: { select: { fullName: true, email: true } },
      subcategory: true,
      _count: { select: { missions: true } },
      occurrences: {
        orderBy: { startsAt: "asc" },
        include: {
          _count: {
            select: { reservations: { where: { status: "CONFIRMED" } } },
          },
        },
      },
    },
  });
  response.json({ data: { items, total: items.length } });
};

export const create: RequestHandler = async (request, response) => {
  const data = adminExperienceSchema.parse(request.body);
  await validateSubcategory(data.category, data.subcategoryId);

  // Cualquier cuenta registrada puede crear planes.
  const owner = await prisma.user.findUnique({ where: { id: data.ownerId } });
  if (!owner)
    throw new HttpError(
      400,
      "INVALID_OWNER",
      "El propietario debe ser una persona registrada.",
    );

  const experience = await prisma.experience.create({ data });
  response
    .status(201)
    .location(`/api/admin/experiences/${experience.id}`)
    .json({ data: experience });
};

export const update: RequestHandler = async (request, response) => {
  const id = idSchema.parse(request.params.id);
  const data = adminExperienceSchema.parse(request.body);
  await validateSubcategory(data.category, data.subcategoryId);

  // Validar que el propietario existe, sin restringirlo al rol antiguo ORGANIZER.
  const owner = await prisma.user.findUnique({ where: { id: data.ownerId } });
  if (!owner)
    throw new HttpError(
      400,
      "INVALID_OWNER",
      "El propietario debe ser una persona registrada.",
    );

  const experience = await atomic(async (tx) => {
    const current = await tx.experience.findUniqueOrThrow({
      where: { id, deletedAt: null },
    });
    await assertPriceChange(
      tx,
      id,
      current.price,
      data.price === undefined ? current.price : data.price,
    );
    const item = await tx.experience.update({
      where: { id, deletedAt: null },
      data,
    });
    const group = await tx.room.findUnique({ where: { experienceId: id } });
    if (group) {
      await tx.room.update({
        where: { id: group.id },
        data: { name: item.title, ownerId: item.ownerId },
      });
      await tx.roomMember.upsert({
        where: { roomId_userId: { roomId: group.id, userId: item.ownerId } },
        create: { roomId: group.id, userId: item.ownerId },
        update: {},
      });
    }
    return item;
  });
  response.json({ data: experience });
};

export const remove: RequestHandler = async (request, response) => {
  const id = idSchema.parse(request.params.id);
  await removeEvent(id, request.user!);
  response.status(204).end();
};
