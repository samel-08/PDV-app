/**
 * Transferência SQLite → PostgreSQL (npm run test:postgres): simulação sem
 * gravar, carga confirmada e reconciliada, conversões de tipo, dados efêmeros
 * ignorados e recusas seguras (destino não vazio, origem em outra versão).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { copyFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { criarBancoTeste } from "../helpers/banco-teste";
import { transferirSqliteParaPostgres } from "../../scripts/db/transferencia";

const origem = process.env.PDV_TEST_SQLITE_ORIGEM;

test("transferência SQLite → PostgreSQL", { skip: !process.env.PDV_TEST_POSTGRES_URL || !origem }, async (t) => {
  const banco = await criarBancoTeste("transferencia");
  const db = new PrismaClient({ datasources: { db: { url: banco.url } } });
  try {
    await banco.preparar(db);
    const base = { origem: resolve(origem!), destino: db, destinoUrl: banco.url };

    await t.test("simulação valida tudo e não grava nada", async () => {
      const relatorio = await transferirSqliteParaPostgres({ ...base, confirmar: false });
      assert.equal(relatorio.confirmado, false);
      assert.ok(relatorio.tabelas.find((x) => x.tabela === "Venda")?.linhas === 6);
      assert.equal(await db.venda.count(), 0);
      assert.equal(await db.empresa.count(), 0);
    });

    await t.test("carga confirmada, reconciliada e com tipos corretos", async () => {
      const relatorio = await transferirSqliteParaPostgres({ ...base, confirmar: true });
      assert.equal(relatorio.confirmado, true);
      assert.deepEqual(relatorio.avisos, []);
      const fonte = new DatabaseSync(base.origem, { readOnly: true });
      try {
        for (const { tabela, linhas } of relatorio.tabelas) {
          const { n } = fonte.prepare(`SELECT count(*) AS n FROM "${tabela}"`).get() as { n: number };
          assert.equal(linhas, n, tabela);
        }
      } finally {
        fonte.close();
      }
      assert.equal(await db.venda.count({ where: { empresaId: "origem_a" } }), 3);
      const soma = await db.pagamentoVenda.aggregate({ where: { empresaId: "origem_b" }, _sum: { valor: true } });
      assert.equal(Math.round((soma._sum.valor ?? 0) * 100), 11_340);
      const cobranca = await db.cobrancaLicenca.findFirstOrThrow({ where: { empresaId: "origem_a" } });
      assert.equal(cobranca.valor.toFixed(2), "89.90");
      const categoria = await db.categoria.findFirstOrThrow({ where: { empresaId: "origem_a" } });
      assert.equal(categoria.createdAt.toISOString(), "2024-05-01T10:00:00.000Z");
      assert.equal((await db.webhookEvent.findFirstOrThrow()).processado, true);
      assert.equal((await db.produto.findFirstOrThrow({ where: { empresaId: "origem_b" } })).estoqueAtual, 7.5);
      // Sessões não migram: todos entram de novo após a troca de banco.
      assert.equal(await db.sessaoUsuario.count(), 0);
      assert.equal(relatorio.ignoradas.find((x) => x.tabela === "SessaoUsuario")?.linhas, 2);
      // A sequência continua de onde parou e a unicidade (empresa, número) vale no destino.
      assert.equal((await db.sequenciaVenda.findUniqueOrThrow({ where: { empresaId: "origem_a" } })).ultimoNumero, 3);
      await assert.rejects(
        db.venda.create({
          data: { empresaId: "origem_a", numero: 3, total: 1, formaPagamento: "PIX", valorRecebido: 1, troco: 0, caixaSessaoId: (await db.caixaSessao.findFirstOrThrow({ where: { empresaId: "origem_a" } })).id },
        }),
        /Unique constraint/,
      );
      // Um caixa aberto por empresa também no PostgreSQL (índice parcial).
      await assert.rejects(db.caixaSessao.create({ data: { empresaId: "origem_a", valorInicial: 0 } }), /Unique constraint/);
    });

    await t.test("destino com dados ou origem em outra versão são recusados sem alterações", async () => {
      await assert.rejects(transferirSqliteParaPostgres({ ...base, confirmar: true }), /não está vazio/);
      const antiga = resolve("work/postgres-tests/origem-v3.db");
      await copyFile(base.origem, antiga);
      const escrita = new DatabaseSync(antiga);
      escrita.exec("UPDATE _PdvSchema SET versao = 3 WHERE id = 1");
      escrita.close();
      await assert.rejects(transferirSqliteParaPostgres({ ...base, origem: antiga, confirmar: false }), /versão 3/);
      assert.equal(await db.venda.count(), 6);
    });
  } finally {
    await db.$disconnect();
    await banco.remover();
  }
});
