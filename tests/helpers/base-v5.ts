/**
 * Base na versão 5, montada só com as migrações já publicadas, e gravações no
 * formato da v5 (apenas reais). Usada para ensaiar a v6 nos dois bancos.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { readFile } from "node:fs/promises";
import { KNOWN_CHECKSUMS } from "../../scripts/db/migrate";
import { CHECKSUMS_CONHECIDOS } from "../../scripts/db/postgres";
import { dividirSql } from "../../scripts/db/sql";

type Db = Prisma.TransactionClient;

export async function instalarV5(db: PrismaClient, schema?: string) {
  const arquivos = schema
    ? ["postgresql/migrations/0001_v4.sql", "postgresql/migrations/0002_v5.sql"]
    : ["000_fresh", "004_admin", "005_pagamentos_usuarios", "006_seguranca_notificacoes"].map(
        (nome) => `operational-migrations/${nome}.sql`,
      );
  if (schema) await db.$executeRawUnsafe(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
  await db.$transaction(
    async (tx) => {
      if (schema) await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
      for (const arquivo of arquivos)
        for (const sql of dividirSql(await readFile(`prisma/${arquivo}`, "utf8")))
          if (!/^PRAGMA\b/i.test(sql)) await tx.$executeRawUnsafe(sql);
      await tx.$executeRawUnsafe(
        schema
          ? `CREATE TABLE "_PdvSchema" ("id" INTEGER PRIMARY KEY, "versao" INTEGER NOT NULL, "checksum" TEXT NOT NULL, "provedor" TEXT NOT NULL, "instaladoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`
          : "CREATE TABLE _PdvSchema (id INTEGER PRIMARY KEY, versao INTEGER NOT NULL, checksum TEXT NOT NULL)",
      );
      await tx.$executeRawUnsafe(
        schema
          ? `INSERT INTO "_PdvSchema" ("id","versao","checksum","provedor") VALUES (1, 5, '${CHECKSUMS_CONHECIDOS[5]}', 'postgresql')`
          : `INSERT INTO _PdvSchema VALUES (1, 5, '${KNOWN_CHECKSUMS[5]}')`,
      );
    },
    { timeout: 60_000 },
  );
}

const AGORA = "CURRENT_TIMESTAMP";

/** Venda completa como a v5 grava: só colunas em reais. */
export async function venderComoV5(
  db: Db,
  v: {
    id: string;
    empresaId: string;
    numero: number;
    caixaId: string;
    produtoId: string;
    itens: { quantidade: number; preco: number; custo: number; subtotal: number }[];
    pagamentos: [forma: string, valor: number][];
    total: number;
    recebido: number;
    troco: number;
    dinheiro: number;
  },
) {
  const x = (sql: string) => db.$executeRawUnsafe(sql);
  await x(`INSERT INTO "Venda" ("id","empresaId","numero","total","formaPagamento","valorRecebido","troco","caixaSessaoId")
    VALUES ('${v.id}','${v.empresaId}',${v.numero},${v.total},'MULTIPLO',${v.recebido},${v.troco},'${v.caixaId}')`);
  for (const [i, it] of v.itens.entries())
    await x(`INSERT INTO "ItensVenda" ("id","empresaId","quantidade","precoUnitario","precoCustoSnapshot","subtotal","vendaId","produtoId")
      VALUES ('${v.id}_i${i}','${v.empresaId}',${it.quantidade},${it.preco},${it.custo},${it.subtotal},'${v.id}','${v.produtoId}')`);
  for (const [i, [forma, valor]] of v.pagamentos.entries())
    await x(`INSERT INTO "PagamentoVenda" ("id","empresaId","formaPagamento","valor","vendaId")
      VALUES ('${v.id}_p${i}','${v.empresaId}','${forma}',${valor},'${v.id}')`);
  await x(`INSERT INTO "MovimentacaoCaixa" ("id","empresaId","tipo","valor","caixaSessaoId","referenciaVendaId")
    VALUES ('${v.id}_m','${v.empresaId}','VENDA',${v.dinheiro},'${v.caixaId}','${v.id}')`);
}

/** Duas empresas com valores-limite: 0,01, 0,1 + 0,2, altos, negativos, nulos e vários pagamentos. */
export async function popularV5(db: PrismaClient, schema?: string) {
  await db.$transaction(
    async (tx) => {
      if (schema) await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
      const x = (sql: string) => tx.$executeRawUnsafe(sql);
      for (const e of ["a", "b"]) {
        await x(`INSERT INTO "Empresa" ("id","nome","updatedAt") VALUES ('${e}','Loja ${e}',${AGORA})`);
        await x(`INSERT INTO "Produto" ("id","empresaId","codigo","nome","precoCusto","precoVenda","unidadeMedida","estoqueAtual","updatedAt")
          VALUES ('prod_${e}','${e}','1','Queijo',28.9,45.55,'KG',7.125,${AGORA})`);
        await x(`INSERT INTO "Produto" ("id","empresaId","codigo","nome","precoCusto","precoVenda","updatedAt")
          VALUES ('caro_${e}','${e}','2','Caro',0.01,9999999.99,${AGORA})`);
        await x(`INSERT INTO "CaixaSessao" ("id","empresaId","valorInicial","saldoFinalEsperado","saldoFinalInformado","diferenca","status")
          VALUES ('fechado_${e}','${e}',100.1,100.39999999999999,100.05,-0.35,'FECHADO')`);
        await x(`INSERT INTO "MovimentacaoCaixa" ("id","empresaId","tipo","valor","caixaSessaoId") VALUES ('ab_${e}','${e}','ABERTURA',100.1,'fechado_${e}')`);
        await x(`INSERT INTO "MovimentacaoCaixa" ("id","empresaId","tipo","valor","caixaSessaoId") VALUES ('sg_${e}','${e}','SANGRIA',-0.01,'fechado_${e}')`);
        await x(`INSERT INTO "CaixaSessao" ("id","empresaId","valorInicial") VALUES ('aberto_${e}','${e}',0)`);
        await venderComoV5(tx, {
          id: `v1_${e}`, empresaId: e, numero: 1, caixaId: `fechado_${e}`, produtoId: `prod_${e}`,
          itens: [
            { quantidade: 1, preco: 0.1, custo: 0.07, subtotal: 0.1 },
            { quantidade: 1, preco: 0.2, custo: 0.01, subtotal: 0.2 },
            // Subtotal que a regra nova arredondaria diferente: tem de continuar como gravado.
            { quantidade: 0.5, preco: 10.01, custo: 5, subtotal: 5 },
          ],
          pagamentos: [["PIX", 5], ["DINHEIRO", 0.31], ["CREDITO", 0.01]],
          total: 0.1 + 0.2 + 5, recebido: 5.32, troco: 0.02, dinheiro: 0.29,
        });
        // Venda antiga, anterior a PagamentoVenda.
        await venderComoV5(tx, {
          id: `v2_${e}`, empresaId: e, numero: 2, caixaId: `aberto_${e}`, produtoId: `prod_${e}`,
          itens: [{ quantidade: 0.305, preco: 45.55, custo: 28.9, subtotal: 13.89 }],
          pagamentos: [], total: 13.89, recebido: 13.89, troco: 0, dinheiro: 0,
        });
        await x(`UPDATE "CaixaSessao" SET "saldoFinalEsperado" = 100.38, "diferenca" = -0.33 WHERE "id" = 'fechado_${e}'`);
      }
    },
    { timeout: 60_000 },
  );
}

/** Conteúdo das tabelas monetárias nas colunas da v5. */
export async function retratoV5(db: PrismaClient, schema = "") {
  const prefixo = schema ? `"${schema}".` : "";
  const colunas: Record<string, string> = {
    Produto: "id,precoCusto,precoVenda,estoqueAtual",
    CaixaSessao: "id,valorInicial,saldoFinalEsperado,saldoFinalInformado,diferenca,status",
    Venda: "id,numero,total,valorRecebido,troco",
    ItensVenda: "id,quantidade,precoUnitario,precoCustoSnapshot,subtotal",
    PagamentoVenda: "id,formaPagamento,valor",
    MovimentacaoCaixa: "id,tipo,valor",
  };
  const saida: Record<string, unknown[]> = {};
  for (const [tabela, lista] of Object.entries(colunas))
    saida[tabela] = await db.$queryRawUnsafe(
      `SELECT ${lista.split(",").map((c) => `"${c}"`).join(",")} FROM ${prefixo}"${tabela}" ORDER BY "id"`,
    );
  return saida;
}
