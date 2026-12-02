import "dotenv/config";
import { z } from "zod";

export const config = z
  .object({
    DATABASE_URL: z.string().url(),
    FRONTEND_URL: z.string().url().default("http://localhost:3000"),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    RESEND_API_KEY: z.string().min(1).optional(),
    EMAIL_FROM: z.string().email().optional(),
    EMAIL_TIME_ZONE: z
      .string()
      .default("America/Guayaquil")
      .refine((value) => {
        try {
          new Intl.DateTimeFormat("es", { timeZone: value });
          return true;
        } catch {
          return false;
        }
      }, "Zona horaria de correo no válida."),
    STRIPE_SECRET_KEY: z.string().min(1).optional(),
  })
  .parse(process.env);
