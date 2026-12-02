import "dotenv/config";
import { defineConfig, env } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // Migrations need a direct connection: session advisory locks cannot use a transaction pooler.
  datasource: { url: process.env.DATABASE_URL_UNPOOLED ?? env("DATABASE_URL") },
});
