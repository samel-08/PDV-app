/**
 * Importação de produtos pelas rotas reais, no SQLite ou no PostgreSQL
 * (npm run test:postgres): o relatório só conta o que ficou gravado, mesmo com
 * outra importação, vendas ou o banco ocupado no meio.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { criarBancoTeste } from "../helpers/banco-teste";

const ORIGIN = "http://pdv.teste";
process.env.PDV_SESSION_SECRET = randomBytes(32).toString("hex");
process.env.APP_ORIGIN = ORIGIN;
process.env.PDV_COOKIE_SECURE = "false";
const SENHA = "Somente-teste-123!A";
const PRECO = { precoCusto: 0, precoVenda: 9, precoVendaCentavos: 900 };

type Corpo = Record<string, unknown> & { detalhes?: { line: number; status: string; message?: string }[] };

test("importação de produtos pelas rotas reais", async (t) => {
  const banco = await criarBancoTeste("importacao");
  process.env.DATABASE_URL = banco.url;
  const db = new PrismaClient({ datasources: { db: { url: banco.url } } });
  const { provision } = await import("../../scripts/provision");
  const { gravarEmLotes } = await import("../../src/lib/importar-em-lotes");
  const { runAsTenant } = await import("../../src/lib/tenant-context");
  const rotas = {
    login: (await import("../../src/app/api/auth/login/route")).POST,
    flexivel: (await import("../../src/app/api/produtos/importar-flexivel/executar/route")).POST,
    simples: (await import("../../src/app/api/produtos/importar-csv/route")).POST,
    abrir: (await import("../../src/app/api/caixa/abrir/route")).POST,
    vender: (await import("../../src/app/api/vendas/route")).POST,
  };
  let cookie = "";
  const enviar = async (rota: (r: Request) => Promise<Response>, corpo: unknown, headers: Record<string, string> = {}) => {
    const formulario = corpo instanceof FormData;
    const r = await rota(
      new Request(ORIGIN, {
        method: "POST",
        headers: { origin: ORIGIN, cookie, ...(formulario ? {} : { "content-type": "application/json" }), ...headers },
        body: formulario ? corpo : JSON.stringify(corpo),
      }),
    );
    return { status: r.status, corpo: (await r.json()) as Corpo, headers: r.headers };
  };
  const importar = (rota: "flexivel" | "simples", linhas: string[], opcoes: { mapping?: object; mode?: string } = {}) => {
    const form = new FormData();
    form.set("arquivo", new File([linhas.join("\n")], "produtos.csv"));
    form.set("mapping", JSON.stringify(opcoes.mapping ?? { codigo: 0, nome: 1, precoCusto: 2, precoVenda: 3 }));
    form.set("mode", opcoes.mode ?? "ignorar");
    return enviar(rotas[rota], form);
  };
  const CABECALHO = "Código;Nome;Custo;Preço de venda";
  const contagem = (rota: "flexivel" | "simples", c: Corpo) =>
    rota === "flexivel" ? [c.criados, c.ignorados, c.erros] : [c.imported, c.skipped, c.errors];

  try {
    await banco.preparar(db);
    const { usuarioId } = await provision(db, { empresaId: "loja", empresaNome: "Loja", nome: "Dono", email: "dono@example.com", password: SENHA });
    const login = await enviar(rotas.login, { usuario: "dono@example.com", senha: SENHA });
    cookie = login.headers.get("set-cookie")!.split(";")[0];

    for (const rota of ["flexivel", "simples"] as const) {
      await t.test(`${rota}: código cadastrado por outra pessoa no meio do lote não desfaz as outras linhas`, async () => {
        const codigos = Array.from({ length: 10 }, (_, i) => `${rota}-${i}`);
        let resposta!: ReturnType<typeof importar>;
        // Outra conexão grava o 6º código e só confirma com a importação no meio do lote.
        await db.$transaction(
          async (tx) => {
            await tx.produto.create({ data: { empresaId: "loja", codigo: codigos[5], nome: "Outra pessoa", ...PRECO } });
            resposta = importar(rota, [CABECALHO, ...codigos.map((c) => `${c};Do arquivo;1,00;2,00`)]);
            await new Promise((resolve) => setTimeout(resolve, 1_000));
          },
          { timeout: 10_000 },
        );
        const r = await resposta;
        const gravados = await db.produto.count({ where: { codigo: { in: codigos }, nome: "Do arquivo" } });
        assert.deepEqual([r.status, ...contagem(rota, r.corpo), gravados], [200, 9, 1, 0, 9], JSON.stringify(r.corpo));
      });

      await t.test(`${rota}: o mesmo arquivo enviado duas vezes ao mesmo tempo, em ordens opostas`, async () => {
        const linhas = Array.from({ length: 60 }, (_, i) => `${rota}-dobro-${i};Item ${i};1,00;2,00`);
        const respostas = await Promise.all([importar(rota, [CABECALHO, ...linhas]), importar(rota, [CABECALHO, ...linhas.toReversed()])]);
        const contas = respostas.map((r) => contagem(rota, r.corpo) as number[]);
        assert.deepEqual(respostas.map((r) => r.status), [200, 200]);
        assert.deepEqual([contas[0][0] + contas[1][0], contas[0][1] + contas[1][1], contas[0][2] + contas[1][2]], [60, 60, 0], JSON.stringify(contas));
        assert.equal(await db.produto.count({ where: { codigo: { startsWith: `${rota}-dobro-` } } }), 60);
      });
    }

    await t.test("importação rápida: linha recusada na leitura conta como erro", async () => {
      const r = await importar("simples", [CABECALHO, "R1;Bom;1,00;2,00", "R2;Preço ruim;1,00;dois", ";Sem código;1,00;2,00"]);
      assert.deepEqual([r.status, ...contagem("simples", r.corpo)], [200, 1, 0, 2], JSON.stringify(r.corpo));
    });

    await t.test("arquivo sem coluna de código: cada linha recebe um código próprio", async () => {
      const r = await importar("flexivel", ["Nome;Venda", ...Array.from({ length: 200 }, (_, i) => `Avulso ${i};1,00`)], { mapping: { nome: 0, precoVenda: 1 } });
      assert.deepEqual([r.status, ...contagem("flexivel", r.corpo)], [200, 200, 0, 0]);
    });

    await t.test("atualizar: coluna sem mapear mantém custo, unidade, status e estoque do produto", async () => {
      const dados = { empresaId: "loja", codigo: "Q1", nome: "Queijo", precoCusto: 20, precoCustoCentavos: 2_000, precoVenda: 30, precoVendaCentavos: 3_000 };
      const { id } = await db.produto.create({ data: { ...dados, unidadeMedida: "KG", estoqueAtual: 7.5, estoqueMinimo: 2, ativo: false } });
      const ver = async () => {
        const p = await db.produto.findUniqueOrThrow({ where: { id } });
        return [p.precoCustoCentavos, p.precoVendaCentavos, p.markupPercent, p.unidadeMedida, p.estoqueAtual, p.estoqueMinimo, p.ativo];
      };
      const so = await importar("flexivel", ["Código;Nome;Venda", "Q1;Queijo;40,00"], { mapping: { codigo: 0, nome: 1, precoVenda: 2 }, mode: "atualizar" });
      assert.deepEqual([so.corpo.atualizados, so.corpo.erros], [1, 0]);
      assert.deepEqual(await ver(), [2_000, 4_000, 100, "KG", 7.5, 2, false]);
      // Mapeadas, valem; unidade ou status que o sistema não conhece recusam a linha.
      const mapping = { codigo: 0, nome: 1, precoCusto: 2, precoVenda: 3, unidadeMedida: 4, status: 5 };
      const cheio = (linha: string) => importar("flexivel", ["Código;Nome;Custo;Venda;Un;Status", linha], { mapping, mode: "atualizar" });
      for (const linha of ["Q1;Queijo;1,00;2,00;LT;Ativo", "Q1;Queijo;1,00;2,00;UN;Talvez"])
        assert.deepEqual(contagem("flexivel", (await cheio(linha)).corpo), [0, 0, 1], linha);
      assert.deepEqual(await ver(), [2_000, 4_000, 100, "KG", 7.5, 2, false]);
      assert.equal((await cheio("Q1;Queijo;10,00;15,00;;")).corpo.atualizados, 1);
      assert.deepEqual(await ver(), [1_000, 1_500, 50, "KG", 7.5, 2, false], "célula vazia não é UN nem ativo");
      assert.equal((await cheio("Q1;Queijo;10,00;15,00;UN;Ativo")).corpo.atualizados, 1);
      assert.deepEqual(await ver(), [1_000, 1_500, 50, "UN", 7.5, 2, true]);
    });

    await t.test("atualizar preços durante as vendas: todas as linhas entram e nenhuma baixa se perde", async () => {
      assert.equal((await enviar(rotas.abrir, { valorInicial: 0 })).status, 201);
      // Do maior para o menor: a venda trava pelo id (ordem de cadastro) e a importação grava
      // pelo código. Sem travar os produtos do lote antes, as duas se bloqueariam no PostgreSQL.
      const codigos = Array.from({ length: 40 }, (_, i) => `V${String(99 - i)}`);
      await db.produto.createMany({
        data: codigos.map((codigo) => ({ empresaId: "loja", codigo, nome: codigo, ...PRECO, estoqueAtual: 100 })),
      });
      const produtos = await db.produto.findMany({ where: { codigo: { in: codigos } }, orderBy: { id: "asc" } });
      const vender = () =>
        enviar(
          rotas.vender,
          { itens: produtos.map((p) => ({ produtoId: p.id, quantidade: 1 })).reverse(), pagamentos: [{ formaPagamento: "DINHEIRO", valor: 999 }] },
          { "idempotency-key": randomUUID() },
        );
      const atualizar = (preco: string) =>
        importar("flexivel", ["Código;Nome;Venda", ...codigos.map((c) => `${c};${c};${preco}`)], { mapping: { codigo: 0, nome: 1, precoVenda: 2 }, mode: "atualizar" });
      const respostas = await Promise.all([vender(), atualizar("2,00"), vender(), atualizar("3,00"), vender(), vender()]);
      assert.deepEqual(respostas.map((r) => r.status), [201, 200, 201, 200, 201, 201], JSON.stringify(respostas.map((r) => r.corpo.error)));
      for (const i of [1, 3]) assert.deepEqual([respostas[i].corpo.atualizados, respostas[i].corpo.erros], [40, 0]);
      const depois = await db.produto.findMany({ where: { codigo: { in: codigos } } });
      assert.ok(depois.every((p) => p.estoqueAtual === 96 && [200, 300].includes(p.precoVendaCentavos)), "4 vendas de cada produto");
    });

    if (banco.provedor === "sqlite")
      await t.test("SQLite: a importação espera a vez na fila das vendas", async () => {
        // A fila de lib/transacao, com uma venda ainda em andamento.
        const fila = globalThis as unknown as { pdvFilaEscrita?: Promise<unknown> };
        let vendaTerminou = false;
        fila.pdvFilaEscrita = new Promise((resolve) => setTimeout(resolve, 300)).then(() => (vendaTerminou = true));
        const naVez = await runAsTenant({ usuarioId, empresaId: "loja", sessaoId: "teste", cargo: "ADMINISTRADOR", nome: "Dono", empresaNome: "Loja" }, () =>
          gravarEmLotes([{ codigo: "F1" }], { gravar: async () => vendaTerminou, recusar: () => false }),
        );
        assert.deepEqual(naVez, [true]);
      });

    await t.test("banco ocupado no meio: o que entrou fica, e o resto volta como não gravado", async () => {
      const linhas = Array.from({ length: 60 }, (_, i) => ({ codigo: `L${String(i).padStart(2, "0")}` }));
      let tentativas = 0;
      const saida = await runAsTenant({ usuarioId, empresaId: "loja", sessaoId: "teste", cargo: "ADMINISTRADOR", nome: "Dono", empresaNome: "Loja" }, () =>
        gravarEmLotes(linhas, {
          gravar: async (tx, { codigo }) => {
            if (codigo === "L30") {
              tentativas++;
              throw Object.assign(new Error("Socket timeout"), { code: "P1008" });
            }
            await tx.produto.create({ data: { empresaId: "loja", codigo, nome: codigo, ...PRECO } });
            return `${codigo} ok`;
          },
          recusar: ({ codigo }, { mensagem }) => `${codigo} ${mensagem}`,
        }),
      );
      assert.equal(tentativas, 3);
      assert.deepEqual(saida.map((s) => s.endsWith(" ok")), linhas.map((_, i) => i < 25));
      assert.match(saida[25], /^L25 não foi gravado: o banco de dados está ocupado/);
      assert.equal(await db.produto.count({ where: { codigo: { startsWith: "L" } } }), 25);
    });
  } finally {
    await db.$disconnect();
    const { coreDb } = await import("../../src/lib/db-core");
    await coreDb.$disconnect();
    await banco.remover();
  }
});
