import { PrismaClient } from "@prisma/client";
import { prepareDatabase } from "./db/migrate";
import { preparePostgres } from "./db/postgres";
import { provedorDaUrl } from "../src/lib/db-provedor";
const db = new PrismaClient();
async function main() {
  const provedor = provedorDaUrl(process.env.DATABASE_URL);
  const mode = process.argv[2];
  if (mode !== "init" && mode !== "migrate")
    throw new Error("Use db:init ou db:migrate:legacy.");
  if (provedor === "postgresql") {
    if (mode === "migrate")
      throw new Error(
        "A migração legada é exclusiva do SQLite. Para levar dados ao PostgreSQL use npm run db:transferir.",
      );
    const result = await preparePostgres(db);
    console.log(
      `Banco PostgreSQL (schema ${result.schema}): ${result.mode}${result.de ? ` (v${result.de} → atual)` : ""}.`,
    );
    return;
  }
  const owner =
    mode === "migrate"
      ? {
          id: process.env.MIGRATION_EMPRESA_ID ?? "",
          nome: process.env.MIGRATION_EMPRESA_NOME,
        }
      : undefined;
  const result = await prepareDatabase(db, owner);
  console.log(`Banco: ${result.mode}.`);
  if (result.backup) console.log(`Backup anterior: ${result.backup}`);
}
main()
  .catch((error) => {
    const message =
      error instanceof Error ? error.message : "Falha na preparação";
    console.error(
      /the URL must start with the protocol/i.test(message)
        ? "O cliente Prisma foi gerado para outro provedor. Rode npm run db:generate com a DATABASE_URL correta."
        : message,
    );
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
