/**
 * Banco descartável para testes de integração.
 * - Padrão: arquivo SQLite em work/operational-tests.
 * - Com PDV_TEST_POSTGRES_URL: um schema PostgreSQL exclusivo por execução,
 *   removido ao final (apenas servidores locais: ver scripts/test-postgres.mjs).
 */
import type { PrismaClient } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

export type BancoTeste = {
  provedor: "sqlite" | "postgresql";
  url: string;
  preparar(db: PrismaClient): Promise<void>;
  remover(): Promise<void>;
};

export function comParametro(url: string, chave: string, valor: string) {
  const u = new URL(url);
  u.searchParams.set(chave, valor);
  return u.toString();
}

export async function criarBancoTeste(prefixo: string): Promise<BancoTeste> {
  const base = process.env.PDV_TEST_POSTGRES_URL;
  if (base) {
    const schema = `pdv_t_${prefixo.replace(/\W/g, "")}_${randomBytes(4).toString("hex")}`;
    const url = comParametro(base, "schema", schema);
    return {
      provedor: "postgresql",
      url,
      async preparar(db) {
        const { preparePostgres } = await import("../../scripts/db/postgres");
        await preparePostgres(db, url);
      },
      async remover() {
        const { PrismaClient } = await import("@prisma/client");
        const admin = new PrismaClient({ datasources: { db: { url: base } } });
        try {
          await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        } finally {
          await admin.$disconnect();
        }
      },
    };
  }
  const parent = resolve("work/operational-tests");
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, `${prefixo}-`));
  const file = join(directory, "fixture.db");
  await writeFile(file, "");
  return {
    provedor: "sqlite",
    url: `file:${file.replaceAll("\\", "/")}`,
    async preparar(db) {
      const { prepareDatabase } = await import("../../scripts/db/migrate");
      await prepareDatabase(db);
    },
    async remover() {
      await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
  };
}
