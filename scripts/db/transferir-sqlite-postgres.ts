/**
 * Uso (cliente Prisma gerado para PostgreSQL, DATABASE_URL = destino):
 *   npm run db:transferir -- --origem caminho/do/banco.db            # simulação
 *   npm run db:transferir -- --origem caminho/do/banco.db --confirmar
 * Procedimento completo em docs/postgresql-producao.md.
 */
import { PrismaClient } from "@prisma/client";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { provedorDaUrl } from "../../src/lib/db-provedor";
import { transferirSqliteParaPostgres } from "./transferencia";

async function main() {
  const args = process.argv.slice(2);
  const indice = args.indexOf("--origem");
  const origem = indice >= 0 ? args[indice + 1] : undefined;
  if (!origem || !existsSync(resolve(origem)))
    throw new Error("Informe --origem com o arquivo SQLite existente.");
  const destinoUrl = process.env.DATABASE_URL ?? "";
  if (provedorDaUrl(destinoUrl) !== "postgresql")
    throw new Error("DATABASE_URL precisa apontar para o PostgreSQL de destino.");
  const confirmar = args.includes("--confirmar");
  const db = new PrismaClient();
  try {
    const relatorio = await transferirSqliteParaPostgres({
      origem: resolve(origem),
      destino: db,
      destinoUrl,
      confirmar,
    });
    for (const { tabela, linhas } of relatorio.tabelas)
      console.log(`${tabela.padEnd(24)} ${linhas}`);
    for (const { tabela, linhas } of relatorio.ignoradas)
      console.log(`${tabela.padEnd(24)} ${linhas} (não copiada: dado efêmero)`);
    for (const aviso of relatorio.avisos) console.warn(`Aviso: ${aviso}`);
    console.log(
      confirmar
        ? "Transferência concluída e reconciliada."
        : "Simulação concluída e reconciliada; nada foi gravado. Repita com --confirmar.",
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Falha na transferência");
  process.exitCode = 1;
});
