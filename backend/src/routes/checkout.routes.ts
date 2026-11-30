import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { createSession, verifySession } from "../controllers/checkout.controller.js";

export const checkoutRouter = Router();

checkoutRouter.post("/session", requireAuth, createSession);
checkoutRouter.post("/verify", requireAuth, verifySession);
