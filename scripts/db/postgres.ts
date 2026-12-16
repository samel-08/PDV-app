/**
 * Instalador versionado do schema operacional em PostgreSQL.
 *
 * - Só instala em um schema vazio; um schema com tabelas e sem o marcador
 *   _PdvSchema é recusado sem nenhuma alteração.
 * - Confere os checksums do manifesto (prisma/postgresql/migrations) antes de
 *   tocar no banco e aplica tudo em uma única transação (DDL transacional).
 * - Um advisory lock serializa instaladores concorrentes (réplicas subindo
 *   juntas).
 * - Banco já instalado numa versão publicada (marcador conhecido) recebe só os
 *   incrementos posteriores, na mesma transação. Faça pg_dump antes.
 * - Novas versões entram como novos arquivos no manifesto; nunca edite um
 *   arquivo já publicado (o checksum muda e o instalador recusa).
 */
import type { PrismaClient } from "@prisma/client";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { SCHEMA_VERSION } from "./migrate";

const pasta = resolve("prisma/postgresql");
const lf = (texto: string) => texto.replace(/\r\n/g, "\n");
const hash = (texto: string) =>
  createHash("sha256").update(lf(texto)).digest("hex");

type Manifesto = {
  versao: number;
  schema: string;
  migracoes: { versao: number; arquivo: string; sha256: string }[];
};

export type ResultadoPostgres = {
  mode: "fresh" | "current" | "upgraded";
  schema: string;
  /** Versão anterior, quando houve atualização. */
  de?: number;
};

/** Marcadores (checksum do manifesto) das versões PostgreSQL publicadas. */
const CHECKSUMS_CONHECIDOS: Record<number, string> = {
  // commit 80c666b
  4: "71520ceaf5822ee1b76be3ee55c225019d91c0064ad76f2e88cc4ae6d0057741",
};

/** Schema alvo indicado em ?schema= (padrão public), validado como identificador. */
export function schemaDaUrl(url: string): string {
  const schema = new URL(url).searchParams.get("schema") ?? "public";
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(schema))
    throw new Error("Nome de schema PostgreSQL inválido em DATABASE_URL.");
  return schema;
}

/** Divide o DDL gerado pelo Prisma em instruções (não há ; em literais). */
export function instrucoesSql(texto: string): string[] {
  return lf(texto)
    .replace(/^\s*--.*$/gm, "")
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function manifestoPostgres() {
  const manifesto = JSON.parse(
    await readFile(join(pasta, "migrations", "manifest.json"), "utf8"),
  ) as Manifesto;
  if (manifesto.versao !== SCHEMA_VERSION)
    throw new Error(
      `Manifesto PostgreSQL na versão ${manifesto.versao}; o aplicativo espera ${SCHEMA_VERSION}.`,
    );
  if (
    hash(await readFile(join(pasta, "schema.prisma"), "utf8")) !==
    manifesto.schema
  )
    throw new Error(
      "prisma/postgresql/schema.prisma não corresponde ao manifesto. Rode npm run db:schema:postgres.",
    );
  const arquivos: { versao: number; arquivo: string; texto: string }[] = [];
  for (const migracao of manifesto.migracoes) {
    const texto = await readFile(
      join(pasta, "migrations", migracao.arquivo),
      "utf8",
    );
    if (hash(texto) !== migracao.sha256)
      throw new Error(
        `Migração ${migracao.arquivo} difere do manifesto (checksum). Nada foi aplicado.`,
      );
    arquivos.push({ versao: migracao.versao, arquivo: migracao.arquivo, texto });
  }
  return { arquivos, checksum: hash(JSON.stringify(manifesto)) };
}

export async function preparePostgres(
  db: PrismaClient,
  url = process.env.DATABASE_URL ?? "",
): Promise<ResultadoPostgres> {
  const schema = schemaDaUrl(url);
  const { arquivos, checksum } = await manifestoPostgres();
  return db.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(
        "SELECT pg_advisory_xact_lock(hashtext($1))",
        `pdv-schema:${schema}`,
      );
      const existe = await tx.$queryRawUnsafe<{ n: number }[]>(
        "SELECT count(*)::int AS n FROM pg_namespace WHERE nspname = $1",
        schema,
      );
      if (!existe[0]?.n)
        await tx.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
      const tabelas = await tx.$queryRawUnsafe<{ table_name: string }[]>(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = $1",
        schema,
      );
      if (tabelas.some((t) => t.table_name === "_PdvSchema")) {
        const [marca] = await tx.$queryRawUnsafe<
          { versao: number; checksum: string }[]
        >(`SELECT versao, checksum FROM "${schema}"."_PdvSchema" WHERE id = 1`);
        if (marca?.versao === SCHEMA_VERSION && marca.checksum === checksum)
          return { mode: "current" as const, schema };
        if (
          marca &&
          marca.versao < SCHEMA_VERSION &&
          CHECKSUMS_CONHECIDOS[marca.versao] === marca.checksum
        ) {
          await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
          for (const { texto } of arquivos.filter((a) => a.versao > marca.versao))
            for (const instrucao of instrucoesSql(texto))
              await tx.$executeRawUnsafe(instrucao);
          await tx.$executeRawUnsafe(
            `UPDATE "_PdvSchema" SET "versao" = $1, "checksum" = $2 WHERE "id" = 1`,
            SCHEMA_VERSION,
            checksum,
          );
          return { mode: "upgraded" as const, schema, de: marca.versao };
        }
        throw new Error(
          `Banco PostgreSQL com marcador v${marca?.versao ?? "?"} diferente do manifesto atual. Nada foi alterado.`,
        );
      }
      if (tabelas.length > 0)
        throw new Error(
          `O schema "${schema}" já contém ${tabelas.length} tabela(s) sem o marcador _PdvSchema. Use um banco vazio; nada foi alterado.`,
        );
      await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
      for (const { texto } of arquivos)
        for (const instrucao of instrucoesSql(texto))
          await tx.$executeRawUnsafe(instrucao);
      await tx.$executeRawUnsafe(
        `CREATE TABLE "_PdvSchema" ("id" INTEGER PRIMARY KEY, "versao" INTEGER NOT NULL, "checksum" TEXT NOT NULL, "provedor" TEXT NOT NULL, "instaladoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO "_PdvSchema" ("id", "versao", "checksum", "provedor") VALUES (1, $1, $2, 'postgresql')`,
        SCHEMA_VERSION,
        checksum,
      );
      return { mode: "fresh" as const, schema };
    },
    { maxWait: 10_000, timeout: 120_000 },
  );
}

/** Versão instalada (ou null), para o readiness check e a transferência. */
export async function versaoPostgres(
  db: Pick<PrismaClient, "$queryRawUnsafe">,
  url = process.env.DATABASE_URL ?? "",
) {
  const schema = schemaDaUrl(url);
  const tabela = await db.$queryRawUnsafe<{ n: number }[]>(
    "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = $1 AND table_name = '_PdvSchema'",
    schema,
  );
  if (!tabela[0]?.n) return null;
  const [marca] = await db.$queryRawUnsafe<{ versao: number }[]>(
    `SELECT versao FROM "${schema}"."_PdvSchema" WHERE id = 1`,
  );
  return marca?.versao ?? null;
}
