/**
 * Migração v5 → v6 no PostgreSQL: conferência, bloqueio, gatilhos, rollback e,
 * com PDV_TEST_PG_BIN (pasta com pg_dump e pg_restore), backup e restauração.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { CentavosBloqueados } from "../../scripts/db/centavos";
import { preparePostgres, versaoPostgres } from "../../scripts/db/postgres";
import { reverterV6 } from "../../scripts/db/reverter-v6";
import { criarBancoTeste } from "../helpers/banco-teste";
import { instalarV5, popularV5, retratoV5, venderComoV5 } from "../helpers/base-v5";

const url = process.env.PDV_TEST_POSTGRES_URL;
const bin = process.env.PDV_TEST_PG_BIN;
const abrir = (endereco: string) => new PrismaClient({ datasources: { db: { url: endereco } } });

async function base() {
  const banco = await criarBancoTeste("centavos");
  const schema = new URL(banco.url).searchParams.get("schema")!;
  const db = abrir(banco.url);
  await instalarV5(db, schema);
  await popularV5(db, schema);
  return { banco, schema, db, fechar: async () => { await db.$disconnect(); await banco.remover(); } };
}

test("PostgreSQL v5 → v6: histórico, gatilhos, rollback e nova atualização", { skip: !url }, async () => {
  const { banco, schema, db, fechar } = await base();
  try {
    const antes = await retratoV5(db, schema);
    // Duas réplicas subindo juntas: uma atualiza, a outra encontra tudo pronto.
    const outra = abrir(banco.url);
    const resultados = await Promise.all([preparePostgres(db, banco.url), preparePostgres(outra, banco.url)]);
    await outra.$disconnect();
    assert.deepEqual(resultados.map((r) => r.mode).sort(), ["current", "upgraded"]);
    const { centavos } = resultados.find((r) => r.mode === "upgraded")!;
    assert.equal(centavos?.totalDivergencias, 0);
    assert.deepEqual(await retratoV5(db, schema), antes);
    const venda = await db.venda.findUniqueOrThrow({ where: { id: "v1_a" }, include: { itens: { orderBy: { id: "asc" } } } });
    assert.deepEqual([venda.totalCentavos, venda.itens.map((i) => i.subtotalCentavos)], [530, [10, 20, 500]]);
    assert.equal((await db.produto.findUniqueOrThrow({ where: { id: "caro_a" } })).precoVendaCentavos, 999_999_999);

    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
      await venderComoV5(tx, {
        id: "v3_a", empresaId: "a", numero: 3, caixaId: "aberto_a", produtoId: "prod_a",
        itens: [{ quantidade: 2, preco: 0.15, custo: 0.1, subtotal: 0.3 }],
        pagamentos: [["DINHEIRO", 0.5]], total: 0.3, recebido: 0.5, troco: 0.2, dinheiro: 0.3,
      });
      await tx.$executeRawUnsafe(`UPDATE "Produto" SET "precoVenda" = 46.99 WHERE "id" = 'prod_a'`);
    });
    const v3 = await db.venda.findUniqueOrThrow({ where: { id: "v3_a" }, include: { pagamentos: true } });
    assert.deepEqual([v3.totalCentavos, v3.trocoCentavos, v3.pagamentos[0].valorCentavos], [30, 20, 50]);
    assert.equal((await db.produto.findUniqueOrThrow({ where: { id: "prod_a" } })).precoVendaCentavos, 4_699);
    await assert.rejects(db.$executeRawUnsafe(`UPDATE "${schema}"."Venda" SET "totalCentavos" = 1 WHERE "id" = 'v3_a'`), /divergem/);
    await assert.rejects(db.venda.update({ where: { id: "v3_a" }, data: { total: 9, totalCentavos: 1 } }), /divergem/);

    const naV6 = await retratoV5(db, schema);
    await reverterV6(db, banco.url);
    assert.equal(await versaoPostgres(db, banco.url), 5);
    assert.deepEqual(await retratoV5(db, schema), naV6);
    await assert.rejects(reverterV6(db, banco.url), /Nada foi alterado/);
    const [restos] = await db.$queryRawUnsafe<{ n: number }[]>(
      `SELECT ((SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = $1)
        + (SELECT count(*) FROM information_schema.columns WHERE table_schema = $1 AND column_name IN ('totalCentavos','precoVendaCentavos')))::int AS n`,
      schema,
    );
    assert.equal(restos.n, 0);
    const deNovo = await preparePostgres(db, banco.url);
    assert.deepEqual([deNovo.mode, deNovo.de], ["upgraded", 5]);
  } finally {
    await fechar();
  }
});

test("PostgreSQL: divergências bloqueiam sem alterar nada e só passam com aceite", { skip: !url }, async () => {
  const { banco, schema, db, fechar } = await base();
  try {
    await db.$executeRawUnsafe(`UPDATE "${schema}"."Produto" SET "precoCusto" = 0.355 WHERE "id" = 'prod_a'`);
    await db.$executeRawUnsafe(`UPDATE "${schema}"."Venda" SET "troco" = 0.05 WHERE "id" = 'v1_b'`);
    const antes = await retratoV5(db, schema);
    await assert.rejects(preparePostgres(db, banco.url), (erro: unknown) => {
      assert.ok(erro instanceof CentavosBloqueados);
      assert.equal(erro.relatorio.totalFracionados, 1);
      assert.deepEqual(erro.relatorio.divergencias.map((d) => d.regra), ["TROCO"]);
      return true;
    });
    assert.equal(await versaoPostgres(db, banco.url), 5);
    assert.deepEqual(await retratoV5(db, schema), antes);
    const r = await preparePostgres(db, banco.url, { aceitarDivergencias: true });
    assert.equal(r.centavos?.divergenciasAceitas, true);
    assert.equal((await db.produto.findUniqueOrThrow({ where: { id: "prod_a" } })).precoCustoCentavos, 36);
    assert.deepEqual(await retratoV5(db, schema), antes);
  } finally {
    await fechar();
  }
});

test("PostgreSQL: pg_dump da v5 e da v6 restauram em outro banco", { skip: !url || !bin }, async () => {
  const { banco, schema, db, fechar } = await base();
  const pasta = resolve("work/postgres-tests/dump");
  await mkdir(pasta, { recursive: true });
  const admin = abrir(url!);
  const criados: string[] = [];
  const executar = (programa: string, args: string[]) => execFileSync(join(bin!, programa), args, { stdio: "pipe" });
  const semSchema = new URL(url!);
  semSchema.searchParams.delete("schema");
  const restaurar = async (arquivo: string) => {
    const nome = `pdv_t_restaurado_${randomBytes(4).toString("hex")}`;
    await admin.$executeRawUnsafe(`CREATE DATABASE "${nome}"`);
    criados.push(nome);
    const destino = new URL(semSchema);
    destino.pathname = `/${nome}`;
    executar("pg_restore", ["--no-owner", "--exit-on-error", "-d", destino.toString(), arquivo]);
    destino.searchParams.set("schema", schema);
    return destino.toString();
  };
  try {
    const antes = await retratoV5(db, schema);
    const dump = (nome: string) => {
      const arquivo = join(pasta, nome);
      executar("pg_dump", ["-Fc", "-n", schema, "-f", arquivo, semSchema.toString()]);
      return arquivo;
    };
    const v5 = dump("v5.dump");
    const original = await preparePostgres(db, banco.url);
    const v6 = dump("v6.dump");

    const urlV5 = await restaurar(v5);
    const dbV5 = abrir(urlV5);
    try {
      assert.equal(await versaoPostgres(dbV5, urlV5), 5);
      assert.deepEqual(await retratoV5(dbV5, schema), antes);
      assert.deepEqual((await preparePostgres(dbV5, urlV5)).centavos?.somas, original.centavos?.somas);
    } finally {
      await dbV5.$disconnect();
    }
    const urlV6 = await restaurar(v6);
    const dbV6 = abrir(urlV6);
    try {
      assert.equal((await preparePostgres(dbV6, urlV6)).mode, "current");
      assert.deepEqual(await retratoV5(dbV6, schema), antes);
      // Os gatilhos também voltam com o backup.
      await assert.rejects(dbV6.venda.update({ where: { id: "v1_a" }, data: { totalCentavos: 1 } }), /divergem/);
    } finally {
      await dbV6.$disconnect();
    }
  } finally {
    for (const nome of criados) await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${nome}" WITH (FORCE)`);
    await admin.$disconnect();
    await rm(pasta, { recursive: true, force: true });
    await fechar();
  }
});
