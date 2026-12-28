import { PrismaClient } from "@prisma/client";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { CentavosBloqueados, diagnosticarCentavos, resumoCentavos, type RelatorioCentavos } from "./db/centavos";
import { prepareDatabase } from "./db/migrate";
import { reverterV6 } from "./db/reverter-v6";
import { preparePostgres, schemaDaUrl } from "./db/postgres";
import { provedorDaUrl } from "../src/lib/db-provedor";
const db = new PrismaClient();

/** Relatório da conferência dos centavos: ao lado do backup ou em work/. */
async function salvarRelatorio(relatorio: RelatorioCentavos, backup?: string | null) {
  const pasta = backup ? dirname(backup) : resolve("work");
  await mkdir(pasta, { recursive: true });
  const arquivo = join(pasta, `reconciliacao-v6-${Date.now()}.json`);
  await writeFile(arquivo, JSON.stringify(relatorio, null, 2), { mode: 0o600 });
  console.log(`Relatório da reconciliação: ${arquivo}`);
}

/** Só leitura: o que precisaria de revisão antes de atualizar para a v6. */
async function conferir(provedor: "sqlite" | "postgresql") {
  const relatorio = await db.$transaction(
    async (tx) => {
      if (provedor === "postgresql")
        await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schemaDaUrl(process.env.DATABASE_URL ?? "")}"`);
      return diagnosticarCentavos((sql) => tx.$queryRawUnsafe(sql), provedor, "reais");
    },
    { timeout: 10 * 60_000 },
  );
  const pendencias = relatorio.totalFracionados + relatorio.totalDivergencias;
  console.log(pendencias ? resumoCentavos(relatorio) : "Todos os valores estão em centavos exatos e conferem.");
  await salvarRelatorio(relatorio);
  if (pendencias) process.exitCode = 2;
}
async function main() {
  const provedor = provedorDaUrl(process.env.DATABASE_URL);
  const mode = process.argv[2];
  if (mode !== "init" && mode !== "migrate" && mode !== "conferir" && mode !== "reverter")
    throw new Error("Use db:init, db:migrate:legacy, db:centavos:conferir ou db:centavos:reverter.");
  if (mode === "conferir") return conferir(provedor);
  if (mode === "reverter") {
    if (!process.argv.includes("--confirmar"))
      throw new Error(
        "Pare o aplicativo, faça o backup e repita com --confirmar. O banco volta para a v5; os valores em reais já estão atualizados.",
      );
    const { backup } = await reverterV6(db, process.env.DATABASE_URL ?? "");
    console.log("Banco de volta à v5. Publique a versão anterior do aplicativo.");
    if (backup) console.log(`Backup anterior: ${backup}`);
    return;
  }
  const opcoes = { aceitarDivergencias: process.env.PDV_V6_ACEITAR_DIVERGENCIAS === "true" };
  if (provedor === "postgresql") {
    if (mode === "migrate")
      throw new Error(
        "A migração legada é exclusiva do SQLite. Para levar dados ao PostgreSQL use npm run db:transferir.",
      );
    const result = await preparePostgres(db, process.env.DATABASE_URL, opcoes);
    console.log(
      `Banco PostgreSQL (schema ${result.schema}): ${result.mode}${result.de ? ` (v${result.de} → atual)` : ""}.`,
    );
    if (result.centavos) await salvarRelatorio(result.centavos);
    return;
  }
  const owner =
    mode === "migrate"
      ? {
          id: process.env.MIGRATION_EMPRESA_ID ?? "",
          nome: process.env.MIGRATION_EMPRESA_NOME,
        }
      : undefined;
  const result = await prepareDatabase(db, owner, opcoes);
  console.log(`Banco: ${result.mode}.`);
  if (result.backup) console.log(`Backup anterior: ${result.backup}`);
  if (result.centavos && result.backup) await salvarRelatorio(result.centavos, result.backup);
}
main()
  .catch(async (error) => {
    if (error instanceof CentavosBloqueados) await salvarRelatorio(error.relatorio);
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
