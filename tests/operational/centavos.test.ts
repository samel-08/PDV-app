/** Migração v5 → v6 no SQLite: reconciliação, backup, restauração, rollback e gatilhos. */
import assert from "node:assert/strict";
import test from "node:test";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { CentavosBloqueados } from "../../scripts/db/centavos";
import { prepareDatabase, SCHEMA_VERSION } from "../../scripts/db/migrate";
import { reverterV6 } from "../../scripts/db/reverter-v6";
import { dividirSql } from "../../scripts/db/sql";
import { instalarV5, popularV5, retratoV5, venderComoV5 } from "../helpers/base-v5";

const abrir = (arquivo: string) =>
  new PrismaClient({ datasources: { db: { url: `file:${arquivo.replaceAll("\\", "/")}` } } });

async function base(popular = true) {
  await mkdir(resolve("work/operational-tests"), { recursive: true });
  const pasta = await mkdtemp(join(resolve("work/operational-tests"), "centavos-"));
  const arquivo = join(pasta, "v5.db");
  await writeFile(arquivo, "");
  const db = abrir(arquivo);
  await instalarV5(db);
  if (popular) await popularV5(db);
  return {
    db,
    pasta,
    arquivo,
    url: `file:${arquivo}`,
    async fechar() {
      await db.$disconnect();
      await rm(pasta, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
  };
}
const versao = async (db: PrismaClient) =>
  Number((await db.$queryRaw<{ versao: number }[]>`SELECT versao FROM _PdvSchema`)[0].versao);

test("divisor de SQL respeita gatilhos, textos, comentários e corpos $$", () => {
  assert.deepEqual(dividirSql("-- a; b\nSELECT ';' ; SELECT 1"), ["SELECT ';'", "SELECT 1"]);
  assert.equal(dividirSql("CREATE TRIGGER t AFTER INSERT ON x BEGIN SELECT 1; SELECT 2; END;\nSELECT 3;").length, 2);
  assert.equal(dividirSql("CREATE FUNCTION f() AS $$ BEGIN; END; $$;\nSELECT 3;").length, 2);
});

test("v5 → v6: histórico preservado, centavos reconciliados, backup restaurável e rollback", async () => {
  const b = await base();
  try {
    const antes = await retratoV5(b.db);
    const r = await prepareDatabase(b.db);
    assert.equal(r.mode, "upgraded");
    assert.equal(await versao(b.db), SCHEMA_VERSION);
    assert.deepEqual(await retratoV5(b.db), antes, "nenhum valor em reais muda");
    assert.equal(r.centavos?.divergenciasAceitas, false);
    assert.equal(r.centavos?.totalDivergencias, 0);
    const soma = (campo: string, e: string) =>
      r.centavos!.somas.find((s) => s.tabela === "Venda" && s.campo === campo && s.empresaId === e)?.centavos;
    assert.equal(soma("total", "a"), 530 + 1_389);
    assert.equal(soma("total", "b"), 530 + 1_389);

    const venda = await b.db.venda.findUniqueOrThrow({ where: { id: "v1_a" }, include: { itens: { orderBy: { id: "asc" } }, pagamentos: true } });
    assert.deepEqual([venda.totalCentavos, venda.valorRecebidoCentavos, venda.trocoCentavos], [530, 532, 2]);
    assert.deepEqual(venda.itens.map((i) => i.subtotalCentavos), [10, 20, 500], "histórico não é recalculado");
    assert.equal(venda.pagamentos.reduce((s, p) => s + p.valorCentavos, 0), 532);
    const caixa = await b.db.caixaSessao.findUniqueOrThrow({ where: { id: "fechado_a" } });
    assert.deepEqual([caixa.saldoFinalEsperadoCentavos, caixa.saldoFinalInformadoCentavos, caixa.diferencaCentavos], [10_038, 10_005, -33]);
    const aberto = await b.db.caixaSessao.findUniqueOrThrow({ where: { id: "aberto_a" } });
    assert.deepEqual([aberto.saldoFinalEsperadoCentavos, aberto.diferencaCentavos], [null, null]);
    const caro = await b.db.produto.findUniqueOrThrow({ where: { id: "caro_a" } });
    assert.deepEqual([caro.precoCustoCentavos, caro.precoVendaCentavos], [1, 999_999_999]);
    assert.equal((await b.db.produto.findUniqueOrThrow({ where: { id: "prod_a" } })).estoqueAtual, 7.125);
    assert.equal((await prepareDatabase(b.db)).mode, "current");

    // Restauração: o backup é a v5 intacta e aceita a atualização de novo.
    const restaurado = join(b.pasta, "restaurado.db");
    await copyFile(r.backup!, restaurado);
    const copia = abrir(restaurado);
    try {
      assert.equal(await versao(copia), 5);
      assert.deepEqual(await retratoV5(copia), antes);
      const outra = await prepareDatabase(copia);
      assert.deepEqual(outra.centavos?.somas, r.centavos?.somas);
    } finally {
      await copia.$disconnect();
    }

    // Aplicação anterior sobre o banco v6: os gatilhos preenchem os centavos.
    await venderComoV5(b.db, {
      id: "v3_a", empresaId: "a", numero: 3, caixaId: "aberto_a", produtoId: "prod_a",
      itens: [{ quantidade: 2, preco: 0.15, custo: 0.1, subtotal: 0.3 }],
      pagamentos: [["DINHEIRO", 0.5]], total: 0.3, recebido: 0.5, troco: 0.2, dinheiro: 0.3,
    });
    await b.db.$executeRaw`UPDATE Produto SET precoVenda = 46.99 WHERE id = 'prod_a'`;
    await b.db.$executeRaw`UPDATE CaixaSessao SET status = 'FECHADO', saldoFinalEsperado = 0.3, saldoFinalInformado = 0.29, diferenca = -0.01 WHERE id = 'aberto_a'`;
    const v3 = await b.db.venda.findUniqueOrThrow({ where: { id: "v3_a" }, include: { itens: true, pagamentos: true } });
    assert.deepEqual([v3.totalCentavos, v3.valorRecebidoCentavos, v3.trocoCentavos, v3.itens[0].precoUnitarioCentavos, v3.pagamentos[0].valorCentavos], [30, 50, 20, 15, 50]);
    assert.equal((await b.db.produto.findUniqueOrThrow({ where: { id: "prod_a" } })).precoVendaCentavos, 4_699);
    assert.equal((await b.db.caixaSessao.findUniqueOrThrow({ where: { id: "aberto_a" } })).diferencaCentavos, -1);

    // Centavos que não conferem com os reais são recusados pelo banco.
    await assert.rejects(b.db.$executeRaw`UPDATE Venda SET totalCentavos = 1 WHERE id = 'v3_a'`, /divergem/);
    await assert.rejects(b.db.$executeRaw`UPDATE Venda SET total = 9, totalCentavos = 1 WHERE id = 'v3_a'`, /divergem/);
    await assert.rejects(
      b.db.produto.create({ data: { empresaId: "a", codigo: "9", nome: "x", precoCusto: 1, precoVenda: 2, precoVendaCentavos: 201 } }),
      /divergem/,
    );
    assert.equal((await b.db.venda.findUniqueOrThrow({ where: { id: "v3_a" } })).totalCentavos, 30);

    // Rollback do banco: volta à v5 sem perder o que foi vendido na v6, e sobe de novo.
    const naV6 = await retratoV5(b.db);
    const volta = await reverterV6(b.db, b.url);
    assert.ok(volta.backup);
    assert.equal(await versao(b.db), 5);
    assert.deepEqual(await retratoV5(b.db), naV6);
    const resto = await b.db.$queryRaw<{ name: string }[]>`SELECT name FROM sqlite_master WHERE type = 'trigger' OR name = 'EnvioNotificacao' OR sql LIKE '%precoVendaCentavos%'`;
    assert.deepEqual(resto, []);
    await assert.rejects(reverterV6(b.db, b.url), /Nada foi alterado/);
    assert.equal((await prepareDatabase(b.db)).mode, "upgraded");
  } finally {
    await b.fechar();
  }
});

test("base com divergências: bloqueia sem alterar, lista tudo e só prossegue com aceite", async () => {
  const b = await base();
  try {
    await b.db.$executeRaw`UPDATE Produto SET precoCusto = 0.355 WHERE id = 'prod_a'`;
    await b.db.$executeRaw`UPDATE Venda SET troco = 0.05 WHERE id = 'v1_b'`;
    await b.db.$executeRaw`UPDATE CaixaSessao SET saldoFinalEsperado = 90 WHERE id = 'fechado_b'`;
    const antes = await retratoV5(b.db);
    await assert.rejects(prepareDatabase(b.db), (erro: unknown) => {
      assert.ok(erro instanceof CentavosBloqueados);
      assert.match(erro.message, /Produto\.precoCusto em prod_a: 0\.355 \(viraria 36/);
      assert.match(erro.message, /PDV_V6_ACEITAR_DIVERGENCIAS/);
      assert.equal(erro.relatorio.totalFracionados, 1);
      assert.deepEqual(erro.relatorio.divergencias.map((d) => [d.regra, d.id]), [
        ["TROCO", "v1_b"], ["CAIXA_ESPERADO", "fechado_b"], ["CAIXA_DIFERENCA", "fechado_b"],
      ]);
      return true;
    });
    assert.equal(await versao(b.db), 5);
    assert.deepEqual(await retratoV5(b.db), antes);
    const colunas = await b.db.$queryRaw<{ name: string }[]>`SELECT name FROM pragma_table_info('Venda') WHERE name LIKE '%Centavos'`;
    assert.deepEqual(colunas, []);

    const r = await prepareDatabase(b.db, undefined, { aceitarDivergencias: true });
    assert.equal(r.centavos?.divergenciasAceitas, true);
    assert.equal(r.centavos?.totalDivergencias, 3);
    assert.deepEqual(await retratoV5(b.db), antes, "os reais originais continuam gravados");
    assert.equal((await b.db.produto.findUniqueOrThrow({ where: { id: "prod_a" } })).precoCustoCentavos, 36);
    assert.equal((await b.db.venda.findUniqueOrThrow({ where: { id: "v1_b" } })).trocoCentavos, 5);
  } finally {
    await b.fechar();
  }
});

test("valor que não cabe em centavos de 32 bits impede a migração mesmo com aceite", async () => {
  const b = await base();
  try {
    await b.db.$executeRaw`UPDATE MovimentacaoCaixa SET valor = 30000000 WHERE id = 'ab_a'`;
    await assert.rejects(prepareDatabase(b.db, undefined, { aceitarDivergencias: true }), /não cabem.*\n.*ab_a/);
    assert.equal(await versao(b.db), 5);
  } finally {
    await b.fechar();
  }
});
