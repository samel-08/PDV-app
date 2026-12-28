import type { PrismaClient, Prisma } from "@prisma/client";
import { readFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
const folder = resolve("prisma/operational-migrations");
const tables = [
  "Categoria",
  "Produto",
  "ConfigBalanca",
  "ConfigSistema",
  "CaixaSessao",
  "Venda",
  "ItensVenda",
  "PagamentoVenda",
  "MovimentacaoCaixa",
  "MovimentacaoEstoque",
];
/** Normaliza CRLF: checkouts Windows com core.autocrlf não alteram o checksum. */
const digest = (value: string) =>
  createHash("sha256").update(value.replace(/\r\n/g, "\n")).digest("hex");
type Db = Prisma.TransactionClient;
import { SCHEMA_VERSION } from "../../src/lib/versao-schema";
import {
  CentavosBloqueados,
  migrarComReconciliacao,
  type RelatorioCentavos,
} from "./centavos";
import { dividirSql } from "./sql";
/** Versão atual do schema operacional gravada em _PdvSchema. */
export { SCHEMA_VERSION };
/**
 * Manifestos exatos das versões publicadas. Só um banco com um destes
 * marcadores recebe a atualização incremental; qualquer outro é recusado.
 */
export const KNOWN_CHECKSUMS: Record<number, string> = {
  // commit 81260f8
  2: "23675e4e81c8861b00701e4c6f515f760d1318da5a671a2950bb528242c515b7",
  // commit b4df9a7
  3: "53e33debe9668bc6f248150d179ca3132e2dcc16d2f99de2995031b80cf96776",
  // commit 80c666b
  4: "14485f459180e3d5bb850c3a7a9daceb8f27f28295abd4dcf32a9d64be0f8499",
  // commit 4ea2b58
  5: "8d6bf52aa1e5476dd87728c0a491ef0c122ef13a5675b186904950a5a8be5a56",
};
/** Incrementos por versão de origem; aplicados em ordem até a versão atual. */
const INCREMENTS: { from: number; file: string }[] = [
  { from: 2, file: "004_admin.sql" },
  { from: 3, file: "005_pagamentos_usuarios.sql" },
  { from: 4, file: "006_seguranca_notificacoes.sql" },
  { from: 5, file: "007_centavos.sql" },
  { from: 5, file: "008_envios.sql" },
];
/** Executado entre as conferências de scripts/db/centavos.ts. */
const CENTAVOS = "007_centavos.sql";

export type OpcoesPreparo = {
  /** Prossegue mesmo com divergências anteriores à v6, já revisadas pelo operador. */
  aceitarDivergencias?: boolean;
};
async function sql(name: string) {
  return readFile(join(folder, name), "utf8");
}
async function execute(db: Db, source: string) {
  for (const statement of dividirSql(source)) {
    if (!/^PRAGMA\b/i.test(statement)) await db.$executeRawUnsafe(statement);
  }
}
/** Aplica os incrementos posteriores à versão instalada, com os centavos conferidos. */
async function aplicarIncrementos(tx: Db, instalada: number, opcoes: OpcoesPreparo) {
  let relatorio: RelatorioCentavos | null = null;
  for (const step of INCREMENTS.filter((s) => s.from >= instalada)) {
    const aplicar = async () => execute(tx, await sql(step.file));
    if (step.file === CENTAVOS)
      relatorio = await migrarComReconciliacao(
        (texto) => tx.$queryRawUnsafe(texto),
        "sqlite",
        aplicar,
        opcoes.aceitarDivergencias,
      );
    else await aplicar();
  }
  return relatorio;
}
/** Mantém o relatório quando a base precisa de revisão; o resto vira erro comum. */
function falhaRevertida(error: unknown, backup: string | null) {
  const mensagem = `A atualização foi revertida. Backup: ${backup ?? "origem vazia"}. ${error instanceof Error ? error.message : "Falha"}`;
  return error instanceof CentavosBloqueados
    ? new CentavosBloqueados(mensagem, error.relatorio)
    : new Error(mensagem);
}
export async function checksum() {
  const files = JSON.parse(
    await readFile(join(folder, "manifest.json"), "utf8"),
  ) as { schema: string; files: Record<string, string> };
  if (
    digest(await readFile(resolve("prisma/schema.prisma"), "utf8")) !==
    files.schema
  )
    throw new Error("Schema alterado sem revisão da migração.");
  for (const [name, hash] of Object.entries(files.files))
    if (digest(await sql(name)) !== hash)
      throw new Error(`SQL alterado sem revisão: ${name}`);
  return digest(JSON.stringify(files));
}
async function snapshot(db: Db) {
  const rows: { table: string; columns: string[]; data: unknown[] }[] = [];
  for (const table of tables) {
    const columns = (
      await db.$queryRawUnsafe<{ name: string }[]>(
        `PRAGMA table_info("${table}")`,
      )
    ).map((c) => c.name);
    if (!columns.length)
      throw new Error(
        `A origem não contém a tabela ${table}. Ensaie uma atualização específica.`,
      );
    rows.push({
      table,
      columns,
      data: await db.$queryRawUnsafe(
        `SELECT ${columns.map((c) => `"${c}"`).join(",")} FROM "${table}" ORDER BY id`,
      ),
    });
  }
  return rows;
}

export async function backupFile(db: PrismaClient, prefix: string) {
  const info = await db.$queryRawUnsafe<{ name: string; file: string }[]>(
    "PRAGMA database_list",
  );
  const file = info.find((d) => d.name === "main")?.file;
  if (!file) throw new Error("O banco de origem precisa ser um arquivo SQLite.");
  const backupDirectory = join(dirname(file), "backups");
  await mkdir(backupDirectory, { recursive: true });
  const backup = join(
    backupDirectory,
    `${prefix}-${Date.now()}-${randomUUID()}.db`,
  );
  await db.$executeRawUnsafe("VACUUM INTO ?", backup);
  return backup;
}

async function assertForeignKeys(tx: Db) {
  if ((await tx.$queryRawUnsafe<unknown[]>("PRAGMA foreign_key_check")).length)
    throw new Error("Referências inválidas: migração revertida.");
}

/** Somente CLI/testes. Nunca é chamado pela inicialização do servidor web. */
export async function prepareDatabase(
  db: PrismaClient,
  owner?: { id: string; nome?: string },
  opcoes: OpcoesPreparo = {},
) {
  const hash = await checksum();
  await db.$executeRawUnsafe("PRAGMA foreign_keys = ON");
  const existing = await db.$queryRaw<
    { name: string }[]
  >`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`;
  if (existing.some((t) => t.name === "_PdvSchema")) {
    const version = await db.$queryRawUnsafe<
      { versao: number; checksum: string }[]
    >("SELECT versao, checksum FROM _PdvSchema WHERE id = 1");
    const installed = Number(version[0]?.versao);
    if (installed === SCHEMA_VERSION && version[0]?.checksum === hash)
      return { mode: "current" as const, backup: null, centavos: null };
    if (
      !KNOWN_CHECKSUMS[installed] ||
      version[0]?.checksum !== KNOWN_CHECKSUMS[installed]
    )
      throw new Error("Versão do banco não corresponde a esta aplicação.");
    // Atualização incremental: backup consistente antes, tudo numa transação.
    const backup = await backupFile(db, `antes-v${SCHEMA_VERSION}`);
    let centavos: RelatorioCentavos | null = null;
    try {
      await db.$transaction(
        async (tx) => {
          centavos = await aplicarIncrementos(tx, installed, opcoes);
          await assertForeignKeys(tx);
          await tx.$executeRawUnsafe(
            "UPDATE _PdvSchema SET versao = ?, checksum = ? WHERE id = 1",
            SCHEMA_VERSION,
            hash,
          );
        },
        { timeout: 10 * 60_000 },
      );
    } catch (error) {
      throw falhaRevertida(error, backup);
    }
    return { mode: "upgraded" as const, backup, centavos: centavos as RelatorioCentavos | null };
  }
  const fresh = existing.length === 0;
  let backup: string | null = null;
  let centavos: RelatorioCentavos | null = null;
  const before = fresh ? [] : await snapshot(db);
  if (!fresh) {
    if (!owner?.id.trim())
      throw new Error(
        "Banco legado: informe explicitamente a empresa de origem em MIGRATION_EMPRESA_ID.",
      );
    if (before.some((t) => t.columns.includes("empresaId")))
      throw new Error(
        "Origem intermediária não reconhecida; nenhuma alteração aplicada.",
      );
    backup = await backupFile(db, "antes-multiempresa");
  }
  await db.$executeRawUnsafe("PRAGMA foreign_keys = OFF");
  try {
    await db.$transaction(
      async (tx) => {
        if (fresh) await execute(tx, await sql("000_fresh.sql"));
        else {
          await execute(tx, await sql("000_foundation.sql"));
          if (!(await tx.empresa.findUnique({ where: { id: owner!.id } }))) {
            if (!owner!.nome?.trim())
              throw new Error(
                "A empresa de origem não existe. Informe também MIGRATION_EMPRESA_NOME.",
              );
            await tx.empresa.create({
              data: { id: owner!.id, nome: owner!.nome! },
            });
          }
          await execute(tx, await sql("001_expand.sql"));
          for (const table of tables)
            await tx.$executeRawUnsafe(
              `UPDATE "${table}" SET empresaId = ? WHERE empresaId IS NULL`,
              owner!.id,
            );
          await execute(tx, await sql("002_constraints.sql"));
          await execute(tx, await sql("003_identity.sql"));
          // Os usuários SaaS antigos nunca eram usados pelo login por .env e podem ter senha de seed.
          // Preserva os registros, mas exige ativação explícita com senha nova para usá-los.
          await tx.usuario.updateMany({ data: { status: "BLOQUEADO" } });
          for (const old of before) {
            const after = await tx.$queryRawUnsafe(
              `SELECT ${old.columns.map((c) => `"${c}"`).join(",")} FROM "${old.table}" ORDER BY id`,
            );
            if (!isDeepStrictEqual(old.data, after))
              throw new Error(`Reconciliação falhou: ${old.table}`);
          }
          const numbers = await tx.$queryRaw<
            { empresaId: string; ultimo: number }[]
          >`SELECT empresaId, MAX(numero) AS ultimo FROM Venda GROUP BY empresaId`;
          for (const row of numbers)
            await tx.sequenciaVenda.create({
              data: {
                empresaId: row.empresaId,
                ultimoNumero: Number(row.ultimo),
              },
            });
        }
        centavos = await aplicarIncrementos(tx, 2, opcoes);
        await assertForeignKeys(tx);
        await tx.$executeRawUnsafe(
          "CREATE TABLE _PdvSchema (id INTEGER PRIMARY KEY, versao INTEGER NOT NULL, checksum TEXT NOT NULL)",
        );
        await tx.$executeRawUnsafe(
          "INSERT INTO _PdvSchema (id, versao, checksum) VALUES (1, ?, ?)",
          SCHEMA_VERSION,
          hash,
        );
      },
      { timeout: 10 * 60_000 },
    );
  } catch (error) {
    throw falhaRevertida(error, backup);
  } finally {
    await db.$executeRawUnsafe("PRAGMA foreign_keys = ON");
  }
  return {
    mode: fresh ? ("fresh" as const) : ("migrated" as const),
    backup,
    centavos: centavos as RelatorioCentavos | null,
  };
}
