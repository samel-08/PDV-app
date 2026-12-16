/**
 * Gera o cliente Prisma para o provedor em uso:
 *   PDV_DB_PROVIDER=sqlite|postgresql (explícito) ou, na falta dele, o
 *   protocolo da DATABASE_URL (ambiente ou .env). Sem nenhum dos dois: SQLite.
 * O schema PostgreSQL é derivado do canônico (scripts/db/schema-postgres.mjs).
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";

if (!process.env.DATABASE_URL && existsSync(".env")) process.loadEnvFile(".env");
const url = process.env.DATABASE_URL ?? "";
const provedor =
  process.env.PDV_DB_PROVIDER ??
  (/^postgres(ql)?:\/\//.test(url) ? "postgresql" : "sqlite");
if (provedor !== "sqlite" && provedor !== "postgresql") {
  console.error("PDV_DB_PROVIDER deve ser sqlite ou postgresql.");
  process.exit(1);
}
const schema =
  provedor === "postgresql"
    ? "prisma/postgresql/schema.prisma"
    : "prisma/schema.prisma";
const cli = createRequire(import.meta.url).resolve("prisma/build/index.js");
const resultado = spawnSync(
  process.execPath,
  [cli, "generate", "--schema", schema],
  { stdio: "inherit" },
);
if (resultado.status !== 0) process.exit(resultado.status ?? 1);
console.log(`Cliente Prisma gerado para ${provedor}.`);
