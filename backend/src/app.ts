import { webhook } from "./controllers/checkout.controller.js";
import "dotenv/config";
import express from "express";
import cors from "cors";
import { healthRouter } from "./routes/health.routes.js";
import helmet from "helmet";
import { ZodError } from "zod";
import { config } from "./config.js";
import { HttpError } from "./errors.js";
import { authRouter } from "./routes/auth.routes.js";
import { experienceRouter } from "./routes/experience.routes.js";
import { communityRouter } from "./routes/community.routes.js";
import { adminRouter } from "./routes/admin.routes.js";
import { checkoutRouter } from "./routes/checkout.routes.js";

import { requireAuth } from "./middleware/auth.js";
import { list as listCategories } from "./controllers/category.controller.js";

export const app = express();

if (process.env.VERCEL === "1") app.set("trust proxy", 1);

app.disable("x-powered-by");
app.use(helmet());
app.use(cors({ origin: config.FRONTEND_URL, credentials: true }));
app.use((_request, response, next) => {
  response.setHeader("Cache-Control", "no-store");
  next();
});
// Stripe authenticates with its signature, not a browser Origin or session.
app.post(
  "/api/checkout/webhook",
  express.raw({ type: "application/json", limit: "100kb" }),
  webhook,
);
app.use((request, _response, next) => {
  if (
    !["GET", "HEAD", "OPTIONS"].includes(request.method) &&
    request.headers.origin !== config.FRONTEND_URL
  ) {
    throw new HttpError(
      403,
      "INVALID_ORIGIN",
      "Origen de la solicitud no permitido.",
    );
  }
  next();
});
app.use(express.json({ limit: "100kb" }));
app.use("/api", healthRouter);
app.use("/api/auth", authRouter);
app.use("/api/experiences", experienceRouter);
app.use("/api/admin", adminRouter);
app.get("/api/categories", requireAuth, listCategories);
app.use("/api", communityRouter);
app.use("/api/checkout", checkoutRouter);

app.use((_request, response) => {
  response
    .status(404)
    .json({ error: { code: "NOT_FOUND", message: "Ruta no encontrada." } });
});

const handleError: express.ErrorRequestHandler = (
  error,
  _request,
  response,
  _next,
) => {
  if (error instanceof ZodError) {
    response.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: error.issues[0]?.message ?? "Revisa los datos.",
        fields: error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        })),
      },
    });
    return;
  }
  if (error instanceof HttpError) {
    response
      .status(error.status)
      .json({ error: { code: error.code, message: error.message } });
    return;
  }
  if (error.code === "P2002") {
    response.status(409).json({
      error: {
        code: "DUPLICATE",
        message:
          "Ese registro ya existe. Si estás creando una cuenta, revisa el correo.",
      },
    });
    return;
  }
  if (error.code === "P2003") {
    response
      .status(409)
      .json({
        error: {
          code: "IN_USE",
          message:
            "No se puede eliminar: tiene reservas o propuestas asociadas. Retira la publicación o cancela sus fechas.",
        },
      });
    return;
  }
  if (error.code === "P2025") {
    response.status(404).json({
      error: { code: "NOT_FOUND", message: "Registro no encontrado." },
    });
    return;
  }
  if (error.type === "entity.parse.failed") {
    response.status(400).json({
      error: { code: "INVALID_JSON", message: "El JSON no es válido." },
    });
    return;
  }
  if (error.type === "entity.too.large") {
    response.status(413).json({
      error: {
        code: "PAYLOAD_TOO_LARGE",
        message: "La solicitud es demasiado grande.",
      },
    });
    return;
  }
  console.error(error);
  response.status(500).json({
    error: { code: "INTERNAL_ERROR", message: "Ocurrió un error interno." },
  });
};

app.use(handleError);

export default app;
