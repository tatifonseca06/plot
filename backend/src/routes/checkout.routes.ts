import { rateLimit } from "express-rate-limit";
import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import {
  createSession,
  verifySession,
} from "../controllers/checkout.controller.js";

export const checkoutRouter = Router();

checkoutRouter.post(
  "/session",
  requireAuth,
  rateLimit({
    windowMs: 60000,
    limit: 15,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  }),
  createSession,
);
checkoutRouter.post("/verify", requireAuth, verifySession);
