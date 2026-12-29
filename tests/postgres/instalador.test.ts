/**
 * Instalador PostgreSQL (npm run test:postgres): atualização v4 → v6 a partir
 * do marcador publicado, idempotência e recusas sem alteração.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { PrismaClient } from "@prisma/client";
import { criarBancoTeste } from "../helpers/banco-teste";
import { instrucoesSql, preparePostgres } from "../../scripts/db/postgres";
import { SCHEMA_VERSION } from "../../src/lib/versao-schema";

const V4 = "71520ceaf5822ee1b76be3ee55c225019d91c0064ad76f2e88cc4ae6d0057741";

test("instalador PostgreSQL: v4 publicada → v6, idempotente e fail-closed", { skip: !process.env.PDV_TEST_POSTGRES_URL }, async () => {
  const banco = await criarBancoTeste("instalador");
  const schema = new URL(banco.url).searchParams.get("schema")!;
  const db = new PrismaClient({ datasources: { db: { url: banco.url } } });
  try {
    // Simula um banco instalado pela versão publicada (somente 0001_v4.sql).
    const v4 = await readFile("prisma/postgresql/migrations/0001_v4.sql", "utf8");
    await db.$executeRawUnsafe(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
      for (const instrucao of instrucoesSql(v4)) await tx.$executeRawUnsafe(instrucao);
      await tx.$executeRawUnsafe(
        `CREATE TABLE "_PdvSchema" ("id" INTEGER PRIMARY KEY, "versao" INTEGER NOT NULL, "checksum" TEXT NOT NULL, "provedor" TEXT NOT NULL, "instaladoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
      );
      await tx.$executeRawUnsafe(`INSERT INTO "_PdvSchema" VALUES (1, 4, $1, 'postgresql', CURRENT_TIMESTAMP)`, V4);
      await tx.$executeRawUnsafe(
        `INSERT INTO "Usuario" ("id","nome","email","senhaHash","status","createdAt","updatedAt") VALUES ('u1','Dono','dono@example.invalid','x','ATIVO',now(),now())`,
      );
    });

    const { centavos, ...resultado } = await preparePostgres(db, banco.url);
    assert.equal(centavos?.totalDivergencias, 0);
    assert.deepEqual(resultado, { mode: "upgraded", schema, de: 4 });
    assert.equal(await db.usuario.count(), 1);
    assert.equal(await db.notificacaoEmpresa.count(), 0);
    assert.equal(await db.envioNotificacao.count(), 0);
    assert.equal((await db.tokenRedefinicaoSenha.count()), 0);
    const [marca] = await db.$queryRawUnsafe<{ versao: number }[]>(`SELECT versao FROM "${schema}"."_PdvSchema"`);
    assert.equal(marca.versao, SCHEMA_VERSION);
    assert.equal((await preparePostgres(db, banco.url)).mode, "current");

    // Marcador desconhecido: recusado e nada muda.
    await db.$executeRawUnsafe(`UPDATE "${schema}"."_PdvSchema" SET versao = 4, checksum = 'outro'`);
    await assert.rejects(preparePostgres(db, banco.url), /diferente do manifesto/);
    const [depois] = await db.$queryRawUnsafe<{ versao: number }[]>(`SELECT versao FROM "${schema}"."_PdvSchema"`);
    assert.equal(depois.versao, 4);
  } finally {
    await db.$disconnect();
    await banco.remover();
  }
});

test("instalador PostgreSQL: schema com tabelas sem marcador é recusado", { skip: !process.env.PDV_TEST_POSTGRES_URL }, async () => {
  const banco = await criarBancoTeste("estranho");
  const schema = new URL(banco.url).searchParams.get("schema")!;
  const db = new PrismaClient({ datasources: { db: { url: banco.url } } });
  try {
    await db.$executeRawUnsafe(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
    await db.$executeRawUnsafe(`CREATE TABLE "${schema}"."Alheia" (id int)`);
    await assert.rejects(preparePostgres(db, banco.url), /sem o marcador/);
    const tabelas = await db.$queryRawUnsafe<{ n: number }[]>(
      "SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = $1",
      schema,
    );
    assert.equal(tabelas[0].n, 1);
  } finally {
    await db.$disconnect();
    await banco.remover();
  }
});
