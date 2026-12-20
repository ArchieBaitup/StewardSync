import { defineConfig } from "prisma/config";

// Migrations run as the schema owner. The application connects as a
// separate, non-owner role so that Row-Level Security always applies.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL ?? "" },
});
