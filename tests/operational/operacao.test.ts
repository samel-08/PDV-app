/**
 * Vendas, estoque e caixa pelas rotas reais, em centavos, no SQLite ou no
 * PostgreSQL (npm run test:postgres): combinações de pagamento, concorrência e
 * conferência do banco inteiro ao final.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import * as XLSX from "xlsx";
import { diagnosticarCentavos } from "../../scripts/db/centavos";
import { criarBancoTeste } from "../helpers/banco-teste";

const ORIGIN = "http://pdv.teste";
process.env.PDV_SESSION_SECRET = randomBytes(32).toString("hex");
process.env.APP_ORIGIN = ORIGIN;
process.env.PDV_COOKIE_SECURE = "false";
const SENHA = "Somente-teste-123!A";

type Pagamento = [forma: string, valor: number];
type Resposta = { status: number; corpo: Record<string, unknown> };
type Relatorio = {
  totalVendido: number; saldoEsperado: number; diferenca: number | null; qtdVendas: number;
  totalSangrias: number; totalReforcos: number; totaisPorForma: Record<string, number>;
};

test("operação em centavos pelas rotas reais", async (t) => {
  const banco = await criarBancoTeste("operacao");
  process.env.DATABASE_URL = banco.url;
  const db = new PrismaClient({ datasources: { db: { url: banco.url } } });
  const { provision } = await import("../../scripts/provision");
  const rotas = {
    login: (await import("../../src/app/api/auth/login/route")).POST,
    vender: (await import("../../src/app/api/vendas/route")).POST,
    abrir: (await import("../../src/app/api/caixa/abrir/route")).POST,
    fechar: (await import("../../src/app/api/caixa/fechar/route")).POST,
    sangria: (await import("../../src/app/api/caixa/sangria/route")).POST,
    reforco: (await import("../../src/app/api/caixa/reforco/route")).POST,
    estoque: (await import("../../src/app/api/estoque/route")).POST,
    produtos: (await import("../../src/app/api/produtos/route")).POST,
  };
  const produto = (await import("../../src/app/api/produtos/[id]/route")).PATCH;
  const { getDashboardData } = await import("../../src/lib/dashboard-service");
  const { runAsTenant } = await import("../../src/lib/tenant-context");
  let cookie = "";
  const pedido = (corpo: unknown, headers: Record<string, string> = {}, method = "POST") =>
    new Request(ORIGIN, {
      method,
      headers: { origin: ORIGIN, "content-type": "application/json", cookie, ...headers },
      body: JSON.stringify(corpo),
    });
  const ler = async (r: Response): Promise<Resposta> => ({ status: r.status, corpo: await r.json() });
  const chamar = async (rota: Exclude<keyof typeof rotas, "login">, corpo: unknown) => ler(await rotas[rota](pedido(corpo)));
  const vender = async (itens: [id: string, quantidade: number][], pagamentos: Pagamento[], chave: string = randomUUID()) =>
    ler(
      await rotas.vender(
        pedido(
          {
            itens: itens.map(([produtoId, quantidade]) => ({ produtoId, quantidade })),
            pagamentos: pagamentos.map(([formaPagamento, valor]) => ({ formaPagamento, valor })),
          },
          { "idempotency-key": chave },
        ),
      ),
    );
  let codigo = 0;
  const criarProduto = async (precoVenda: number, estoqueAtual: number, precoCusto = 0) => {
    const r = await chamar("produtos", { nome: `Produto ${++codigo}`, codigo: `P${codigo}`, precoCusto, precoVenda, estoqueAtual });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    return r.corpo.id as string;
  };
  const saldo = async (id: string) => (await db.produto.findUniqueOrThrow({ where: { id } })).estoqueAtual;
  const fechar = async (saldoInformado?: number) => {
    const r = await chamar("fechar", { saldoInformado });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    return r.corpo.relatorio as Relatorio;
  };
  const conferir = async () => {
    const schema = banco.provedor === "postgresql" ? new URL(banco.url).searchParams.get("schema") : null;
    const r = await db.$transaction(async (tx) => {
      if (schema) await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
      return diagnosticarCentavos((sql) => tx.$queryRawUnsafe(sql), banco.provedor, "centavos");
    });
    assert.deepEqual([r.totalFracionados, r.divergencias], [0, []]);
  };

  try {
    await banco.preparar(db);
    const { usuarioId } = await provision(db, { empresaId: "loja", empresaNome: "Loja", nome: "Dono", email: "dono@example.com", password: SENHA });
    const login = await rotas.login(pedido({ usuario: "dono@example.com", senha: SENHA }));
    assert.equal(login.status, 200);
    cookie = login.headers.get("set-cookie")!.split(";")[0];
    const noTenant = <T>(fn: () => Promise<T>) =>
      runAsTenant({ usuarioId, empresaId: "loja", sessaoId: "teste", cargo: "ADMINISTRADOR", nome: "Dono", empresaNome: "Loja" }, fn);

    await t.test("combinações de pagamento fecham no centavo, com respostas em reais", async () => {
      assert.equal((await chamar("abrir", { valorInicial: 100.1 })).status, 201);
      const id = await criarProduto(0.1, 1_000, 0.07);
      const queijo = await criarProduto(32.9, 50, 20.01);
      // 0,305 kg a 32,90 = 10,0345 → 10,03; mais 3 × 0,10 = total de 10,33.
      const itens: [string, number][] = [[queijo, 0.305], [id, 3]];
      const casos: [Pagamento[], number, number?][] = [
        [[["DINHEIRO", 10.33]], 201, 0],
        [[["PIX", 10.33]], 201, 0],
        [[["DINHEIRO", 20]], 201, 9.67],
        [[["PIX", 0.01], ["CREDITO", 0.02], ["DEBITO", 0.3], ["OUTROS", 9], ["DINHEIRO", 1]], 201, 0],
        [[["PIX", 10], ["DINHEIRO", 5]], 201, 4.67],
        [[["DINHEIRO", 5], ["DINHEIRO", 5.34]], 201, 0.01],
        [[["PIX", 10.32]], 400],
        [[["PIX", 10.34]], 400],
        [[["CREDITO", 12], ["DINHEIRO", 1]], 400],
        [[["PIX", 10.335]], 400],
        [[["PIX", 0], ["DINHEIRO", 10.33]], 400],
      ];
      for (const [pagamentos, status, troco] of casos) {
        const r = await vender(itens, pagamentos);
        assert.equal(r.status, status, `${JSON.stringify(pagamentos)} ${JSON.stringify(r.corpo)}`);
        if (status !== 201) continue;
        assert.equal(r.corpo.total, 10.33);
        assert.equal(r.corpo.troco, troco);
        assert.ok(!JSON.stringify(r.corpo).includes("Centavos"), "o contrato da API continua em reais");
      }
      assert.equal(await saldo(queijo), 48.17); // 50 - 6 × 0,305
      assert.equal((await chamar("sangria", { valor: 50.05 })).status, 201);
      assert.equal((await chamar("reforco", { valor: 0.01 })).status, 201);
      const painel = await noTenant(() => getDashboardData());
      assert.equal(painel.totalMes, 61.98);
      assert.equal(painel.lucroMes, 24.12); // 6 × (10,33 − 6,10 − 0,21)
      assert.equal(painel.pagamentoMes.reduce((s, p) => s + Math.round(p.value * 100), 0), 6_198);
      const r = await fechar(82);
      assert.equal(r.totalVendido, 61.98);
      assert.deepEqual(r.totaisPorForma, { DINHEIRO: 32.32, PIX: 20.34, DEBITO: 0.3, CREDITO: 0.02, OUTROS: 9 });
      // 100,10 + dinheiro líquido 32,32 − 50,05 + 0,01
      assert.equal(r.saldoEsperado, 82.38);
      assert.equal(r.diferenca, -0.38);
    });

    await t.test("estoque fracionado zera exatamente; ajuste e edição não perdem baixas", async () => {
      assert.equal((await chamar("abrir", { valorInicial: 0 })).status, 201);
      const id = await criarProduto(10, 0.3);
      for (let i = 0; i < 3; i++) assert.equal((await vender([[id, 0.1]], [["PIX", 1]])).status, 201);
      assert.equal(await saldo(id), 0);
      assert.equal((await vender([[id, 0.001]], [["PIX", 0.01]])).status, 409);
      assert.equal((await chamar("estoque", { produtoId: id, tipo: "ENTRADA", quantidade: 2.5, motivo: "Compra" })).corpo.estoqueAtual, 2.5);
      const edicao = await ler(await produto(pedido({ precoVenda: 12.34 }, {}, "PATCH"), { params: Promise.resolve({ id }) }));
      assert.deepEqual([edicao.status, edicao.corpo.precoVenda, edicao.corpo.estoqueAtual], [200, 12.34, 2.5]);
    });

    await t.test("vendas simultâneas: nunca vende além do estoque nem perde baixa", async () => {
      const [a, b] = [await criarProduto(1.99, 5), await criarProduto(0.35, 100)];
      const respostas = await Promise.all(
        // Ordem dos itens alternada: sem ordem fixa de trava isto geraria deadlock.
        Array.from({ length: 12 }, (_, i) => vender(i % 2 ? [[a, 1], [b, 2]] : [[b, 2], [a, 1]], [["DINHEIRO", 3]])),
      );
      const contagem = respostas.map((r) => r.status).sort();
      assert.deepEqual(contagem, [...Array(5).fill(201), ...Array(7).fill(409)], JSON.stringify(respostas.map((r) => r.corpo.error)));
      assert.equal(await saldo(a), 0);
      assert.equal(await saldo(b), 90);
      const numeros = respostas.filter((r) => r.status === 201).map((r) => r.corpo.numero as number);
      assert.equal(new Set(numeros).size, 5);
    });

    await t.test("estoque negativo só com a opção ligada, na venda e na saída", async () => {
      const id = await criarProduto(1, 1);
      const saida = () => chamar("estoque", { produtoId: id, tipo: "SAIDA", quantidade: 1.5, motivo: "Quebra" });
      assert.deepEqual([(await vender([[id, 2]], [["PIX", 2]])).status, (await saida()).status, await saldo(id)], [409, 409, 1]);
      await db.configSistema.update({ where: { empresaId: "loja" }, data: { permitirEstoqueNegativo: true } });
      try {
        assert.deepEqual([(await vender([[id, 2]], [["PIX", 2]])).status, (await saida()).status, await saldo(id)], [201, 200, -2.5]);
      } finally {
        await db.configSistema.update({ where: { empresaId: "loja" }, data: { permitirEstoqueNegativo: false } });
      }
    });

    /** As gravações das rotas falham com o erro dado, como num banco ocupado além do limite. */
    const comBancoOcupado = async (erro: { code?: string; message?: string }, executar: () => Promise<Resposta[]>) => {
      const { prisma } = await import("../../src/lib/db");
      const cliente = prisma as unknown as { $transaction: unknown; produto: object; categoria: object };
      const original = { $transaction: cliente.$transaction, produto: cliente.produto, categoria: cliente.categoria };
      const recusar = () => Promise.reject(Object.assign(new Error(erro.message ?? "ocupado"), erro));
      const semCriar = (modelo: object) => new Proxy(modelo, { get: (alvo, campo) => (campo === "create" ? recusar : Reflect.get(alvo, campo)) });
      Object.assign(cliente, { $transaction: recusar, produto: semCriar(original.produto), categoria: semCriar(original.categoria) });
      try {
        for (const r of await executar())
          assert.deepEqual([r.status, r.corpo.error], [409, "A operação conflitou com outra alteração. Tente novamente."], JSON.stringify(erro));
      } finally {
        Object.assign(cliente, original);
      }
    };

    await t.test("banco ocupado responde 409 para tentar de novo, sem gravar", async () => {
      const id = await criarProduto(1, 10);
      const { POST: criarCategoria } = await import("../../src/app/api/categorias/route");
      for (const erro of [
        { code: "P1008" }, { code: "P2024" }, { code: "P2028" }, { code: "P2034" },
        { message: 'ConnectorError(ConnectorError { kind: QueryError(PostgresError { code: "40P01", message: "deadlock detected" }) })' },
      ])
        await comBancoOcupado(erro, async () => [
          await vender([[id, 1]], [["PIX", 1]]),
          await chamar("estoque", { produtoId: id, tipo: "ENTRADA", quantidade: 1, motivo: "Compra" }),
          await chamar("produtos", { nome: "Ocupado", codigo: "OCUPADO", precoCusto: 0, precoVenda: 1, estoqueAtual: 0 }),
          await ler(await criarCategoria(pedido({ nome: "Ocupada" }))),
          await chamar("sangria", { valor: 1 }),
          await chamar("fechar", {}),
        ]);
      assert.equal(await saldo(id), 10);
    });

    await t.test("mesma chave em paralelo gera uma venda; dados diferentes são recusados", async () => {
      const id = await criarProduto(7.77, 10);
      const chave = randomUUID();
      const respostas = await Promise.all(Array.from({ length: 6 }, () => vender([[id, 1]], [["DINHEIRO", 10]], chave)));
      assert.deepEqual(respostas.map((r) => r.status), Array(6).fill(201));
      assert.equal(new Set(respostas.map((r) => r.corpo.id)).size, 1);
      assert.equal(await saldo(id), 9);
      assert.equal((await vender([[id, 1]], [["DINHEIRO", 10.01]], chave)).status, 409);
    });

    await t.test("entradas de estoque em paralelo com vendas do mesmo produto", async () => {
      const id = await criarProduto(1, 10);
      const respostas = await Promise.all([
        ...Array.from({ length: 6 }, () => vender([[id, 0.7]], [["PIX", 0.7]])),
        ...Array.from({ length: 6 }, () => chamar("estoque", { produtoId: id, tipo: "ENTRADA", quantidade: 0.1, motivo: "Teste" })),
      ]);
      assert.ok(respostas.every((r) => r.status < 300), JSON.stringify(respostas.filter((r) => r.status >= 300)));
      assert.equal(await saldo(id), 6.4); // 10 − 4,2 + 0,6
    });

    const editar = async (id: string, corpo: unknown) =>
      ler(await produto(pedido(corpo, {}, "PATCH"), { params: Promise.resolve({ id }) }));
    const ajustar = (produtoId: string, quantidade: number, estoqueAnterior?: number | null) =>
      chamar("estoque", { produtoId, tipo: "AJUSTE", quantidade, motivo: "Contagem", estoqueAnterior });

    await t.test("saldo gravado por uma tela antiga é recusado, sem apagar a venda feita nesse meio-tempo", async () => {
      const id = await criarProduto(5, 10);
      // O cadastro e o ajuste foram abertos com saldo 10; depois saíram 2,5.
      assert.equal((await vender([[id, 2.5]], [["PIX", 12.5]])).status, 201);
      for (const r of [await editar(id, { nome: "Novo nome", precoVenda: 9, estoqueAtual: 12, estoqueAnterior: 10 }), await ajustar(id, 12, 10)]) {
        assert.deepEqual([r.status, r.corpo.codigo, r.corpo.estoqueAtual], [409, "ESTOQUE_ALTERADO", 7.5]);
        assert.match(String(r.corpo.error), /era 10 e agora é 7,5\. Nada foi salvo/);
      }
      const intacto = await db.produto.findUniqueOrThrow({ where: { id } });
      assert.deepEqual([intacto.estoqueAtual, intacto.precoVendaCentavos, intacto.nome === "Novo nome"], [7.5, 500, false]);
      assert.equal(await db.movimentacaoEstoque.count({ where: { produtoId: id, tipo: "AJUSTE" } }), 0);
      // Sem dizer qual saldo foi visto, o valor absoluto também não é aceito.
      assert.deepEqual([(await editar(id, { estoqueAtual: 12 })).status, (await ajustar(id, 12)).status, await saldo(id)], [400, 400, 7.5]);
      // Um grama de diferença já é outra contagem.
      assert.deepEqual([(await editar(id, { estoqueAtual: 12, estoqueAnterior: 7.501 })).status, (await ajustar(id, 12, 7.499)).status], [409, 409]);
      // Mudar só o preço ou dar entrada não depende do saldo que estava na tela.
      assert.deepEqual([(await editar(id, { precoVenda: 6 })).status, await saldo(id)], [200, 7.5]);
      assert.equal((await chamar("estoque", { produtoId: id, tipo: "ENTRADA", quantidade: 1, motivo: "Compra" })).corpo.estoqueAtual, 8.5);
      // Com o saldo conferido, a alteração passa.
      assert.equal((await editar(id, { estoqueAtual: 12, estoqueAnterior: 8.5 })).corpo.estoqueAtual, 12);
      assert.equal((await ajustar(id, 0.125, 12)).corpo.estoqueAtual, 0.125);
      // null não é "o saldo era zero": com saldo 0, a gravação também é recusada.
      assert.equal((await editar(id, { estoqueAtual: 0, estoqueAnterior: 0.125 })).status, 200);
      assert.deepEqual([(await ajustar(id, 5, null)).status, (await editar(id, { estoqueAtual: 5, estoqueAnterior: null })).status, await saldo(id)], [400, 400, 0]);
      assert.equal((await editar("inexistente", { precoVenda: 1 })).status, 404);
    });

    await t.test("edições e ajustes em paralelo com vendas: nenhuma baixa se perde", async () => {
      for (let rodada = 0; rodada < 5; rodada++) {
        const id = await criarProduto(1, 10);
        const vendas = Array.from({ length: 4 }, () => () => vender([[id, 1]], [["PIX", 1]]));
        const gravacoes = [() => editar(id, { estoqueAtual: 50, estoqueAnterior: 10 }), () => ajustar(id, 90, 10), () => editar(id, { precoVenda: 1, nome: "Só o nome" })];
        // As gravações entram em posições diferentes da disputa a cada rodada.
        const ordem = [...vendas.slice(0, rodada % 5), ...gravacoes, ...vendas.slice(rodada % 5)];
        const respostas = await Promise.all(ordem.map((f) => f()));
        const [editou, ajustou, nome] = respostas.slice(rodada % 5, (rodada % 5) + 3);
        assert.equal(nome.status, 200);
        assert.equal(respostas.filter((r) => r.status === 201).length, 4, JSON.stringify(respostas.map((r) => r.corpo.error)));
        const aceitas = [editou, ajustou].filter((r) => r.status === 200);
        assert.ok(aceitas.length <= 1, "duas gravações sobre o mesmo saldo lido não valem juntas");
        for (const r of [editou, ajustou]) assert.ok([200, 409].includes(r.status), JSON.stringify(r));
        // Aceita só com o saldo ainda em 10, isto é, antes das 4 vendas.
        const inicial = editou.status === 200 ? 50 : ajustou.status === 200 ? 90 : 10;
        assert.equal(await saldo(id), inicial - 4, `rodada ${rodada}`);
      }
      const id = await criarProduto(1, 10);
      const disputa = await Promise.all([20, 30, 40].map((estoqueAtual) => editar(id, { estoqueAtual, estoqueAnterior: 10 })));
      assert.deepEqual(disputa.map((r) => r.status).sort(), [200, 409, 409]);
      assert.equal(await saldo(id), disputa.find((r) => r.status === 200)?.corpo.estoqueAtual);
    });

    await t.test("importação de Excel pelas rotas reais grava os centavos certos e recusa o ambíguo", async () => {
      const livro = XLSX.utils.book_new();
      const folha = XLSX.utils.aoa_to_sheet([
        ["Codigo", "Nome", "Custo", "Venda", "Estoque"],
        ["XLS1", "Geladeira", 999.9, 1234.56, 1.234],
        ["XLS2", "Fogão", "1.000,10", "1.234,56", "0,500"],
        ["XLS3", "Ambíguo", "1.00", "1.234", "1"],
      ]);
      folha.D2.z = "#,##0.00";
      XLSX.utils.book_append_sheet(livro, folha, "Produtos");
      const bytes = new Uint8Array(XLSX.write(livro, { type: "buffer", bookType: "xlsx" }) as Buffer);
      const enviar = async (rota: (r: Request) => Promise<Response>, campos: Record<string, string> = {}) => {
        const form = new FormData();
        form.set("arquivo", new File([bytes], "tabela.xlsx"));
        for (const [campo, valor] of Object.entries(campos)) form.set(campo, valor);
        return ler(await rota(new Request(ORIGIN, { method: "POST", headers: { origin: ORIGIN, cookie }, body: form })));
      };
      const analise = await enviar((await import("../../src/app/api/produtos/importar-flexivel/route")).POST);
      assert.deepEqual((analise.corpo.previewRows as string[][])[0], ["XLS1", "Geladeira", "999,9", "1234,56", "1,234"]);
      const executar = (await import("../../src/app/api/produtos/importar-flexivel/executar/route")).POST;
      const r = await enviar(executar, { mapping: JSON.stringify(analise.corpo.suggestedMapping), mode: "atualizar" });
      assert.deepEqual([r.status, r.corpo.criados, r.corpo.erros], [200, 2, 1], JSON.stringify(r.corpo));
      assert.match(JSON.stringify(r.corpo.detalhes), /"line":4,"status":"erro".*pode ser 1,234 ou 1234/);
      const gravados = await db.produto.findMany({ where: { codigo: { startsWith: "XLS" } }, orderBy: { codigo: "asc" } });
      assert.deepEqual(
        gravados.map((p) => [p.codigo, p.precoCustoCentavos, p.precoVendaCentavos, p.estoqueAtual]),
        [["XLS1", 99_990, 123_456, 1.234], ["XLS2", 100_010, 123_456, 0.5]],
      );
    });

    await t.test("reimportar o mesmo Excel atualiza o produto do código com máscara ou decimal, sem trocar nem duplicar", async () => {
      const executar = (await import("../../src/app/api/produtos/importar-flexivel/executar/route")).POST;
      const importarPreco = async (preco: number) => {
        const folha = XLSX.utils.aoa_to_sheet([["Codigo", "Nome", "Venda"], [12, "Com máscara", preco], [10.5, "Decimal", preco], [12, "Sem máscara", 7]]);
        folha.A2.z = '"MASC"0000';
        const livro = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(livro, folha, "P");
        const form = new FormData();
        form.set("arquivo", new File([new Uint8Array(XLSX.write(livro, { type: "buffer", bookType: "xlsx" }) as Buffer)], "codigos.xlsx"));
        form.set("mapping", JSON.stringify({ codigo: 0, nome: 1, precoVenda: 2 }));
        form.set("mode", "atualizar");
        const { corpo } = await ler(await executar(new Request(ORIGIN, { method: "POST", headers: { origin: ORIGIN, cookie }, body: form })));
        return [corpo.criados, corpo.atualizados, corpo.erros];
      };
      assert.deepEqual(await importarPreco(3), [3, 0, 0]);
      assert.deepEqual(await importarPreco(4), [0, 3, 0]);
      const gravados = await db.produto.findMany({ where: { codigo: { in: ["MASC0012", "10.5", "12"] } }, orderBy: { codigo: "asc" } });
      assert.deepEqual(gravados.map((p) => [p.codigo, p.nome, p.precoVendaCentavos]), [["10.5", "Decimal", 400], ["12", "Sem máscara", 700], ["MASC0012", "Com máscara", 400]]);
    });

    await t.test("fechamento em paralelo com vendas, sangrias e reforços: o saldo esperado é o gravado", async () => {
      const id = await criarProduto(3.33, 1_000);
      const operacoes = await Promise.all([
        ...Array.from({ length: 8 }, () => vender([[id, 1]], [["DINHEIRO", 5]])),
        chamar("fechar", { saldoInformado: 10 }),
        chamar("sangria", { valor: 1.11 }),
        chamar("reforco", { valor: 2.22 }),
      ]);
      assert.equal(operacoes[8].status, 200, JSON.stringify(operacoes[8].corpo));
      for (const r of operacoes) assert.ok([200, 201, 400, 409].includes(r.status), JSON.stringify(r));
      const [caixa] = await db.caixaSessao.findMany({ where: { status: "FECHADO" }, orderBy: { fechadoEm: "desc" }, take: 1 });
      const soma = await db.movimentacaoCaixa.aggregate({ where: { caixaSessaoId: caixa.id }, _sum: { valorCentavos: true } });
      assert.equal(caixa.saldoFinalEsperadoCentavos, soma._sum.valorCentavos);
      assert.equal(caixa.diferencaCentavos, 1_000 - caixa.saldoFinalEsperadoCentavos!);
      assert.equal(await db.caixaSessao.count({ where: { status: "ABERTO" } }), 0);
    });

    await t.test("abrir duas vezes ao mesmo tempo deixa um só caixa aberto", async () => {
      await comBancoOcupado({ code: "P2028" }, async () => [await chamar("abrir", { valorInicial: 1 })]);
      const r = await Promise.all([chamar("abrir", { valorInicial: 1 }), chamar("abrir", { valorInicial: 2 })]);
      assert.deepEqual(r.map((x) => x.status).sort(), [201, 400]);
      await fechar();
    });

    await t.test("valores altos: somas passam de 2^31 centavos e o excesso é recusado", async () => {
      assert.equal((await chamar("abrir", { valorInicial: 9_999_999.99 })).status, 201);
      const caro = await criarProduto(9_999_999.99, 100);
      assert.equal((await vender([[caro, 1]], [["DINHEIRO", 9_999_999.99]])).status, 201);
      assert.equal((await vender([[caro, 1]], [["DINHEIRO", 9_999_999.99]])).status, 201);
      assert.equal((await vender([[caro, 1]], [["PIX", 9_999_999.99]])).status, 201);
      const acima = await vender([[caro, 3]], [["PIX", 9_999_999.99], ["CREDITO", 9_999_999.99], ["DEBITO", 9_999_999.99]]);
      assert.equal(acima.status, 400);
      const painel = await noTenant(() => getDashboardData());
      assert.ok(painel.totalMes > 29_999_999.97);
      const recusado = await chamar("fechar", { saldoInformado: 1 });
      assert.equal(recusado.status, 409);
      assert.equal((await chamar("sangria", { valor: 9_999_999.99 })).status, 201);
      assert.equal((await fechar()).saldoEsperado, 19_999_999.98);
    });

    await t.test("o banco inteiro reconcilia ao final", conferir);
  } finally {
    await db.$disconnect();
    const { coreDb } = await import("../../src/lib/db-core");
    await coreDb.$disconnect();
    await banco.remover();
  }
});
