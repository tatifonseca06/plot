import { listUsers, changeRole } from "../controllers/profile.controller.js";
import { prisma } from "../db.js";
import {
  listReports,
  resolveReport,
} from "../controllers/report.controller.js";
import { deliverPendingEmails } from "../services/email.service.js";
import { Router } from "express";
import { requireAuth, requireAdmin } from "../middleware/auth.js";
import * as controller from "../controllers/admin.controller.js";

export const adminRouter = Router();
adminRouter.use(requireAuth, requireAdmin);
adminRouter.get("/organizers", controller.listOrganizers);
adminRouter.get("/experiences", controller.listExperiences);
adminRouter.post("/experiences", controller.create);
adminRouter.put("/experiences/:id", controller.update);
adminRouter.delete("/experiences/:id", controller.remove);

adminRouter.post("/notifications/retry", async (_req, res) => {
  res.json({ data: await deliverPendingEmails() });
});

adminRouter.get("/reports", listReports);
adminRouter.patch("/reports/:id", resolveReport);

adminRouter.get("/payments/review", async (_req, res) => {
  const [checkouts, reservations] = await Promise.all([
    prisma.checkoutAttempt.findMany({
      where: { status: { in: ["REFUND_REQUIRED", "CANCELLED"] } },
      select: {
        id: true,
        status: true,
        sessionId: true,
        amount: true,
        title: true,
        createdAt: true,
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.reservation.findMany({
      where: { status: "CANCELLED", stripeSessionId: { not: null } },
      select: {
        id: true,
        stripeSessionId: true,
        occurrence: { select: { experience: { select: { title: true } } } },
      },
    }),
  ]);
  res.json({ data: { checkouts, reservations } });
});

adminRouter.get("/users", listUsers);
adminRouter.patch("/users/:id/role", changeRole);
