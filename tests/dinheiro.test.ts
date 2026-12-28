import assert from "node:assert/strict";
import test from "node:test";
import {
  centavosDeNumero,
  centavosDePlanilha,
  centavosParaCampo,
  emReais,
  gravarCentavos,
  mediaCentavos,
  milesimos,
  normalizarQuantidade,
  precoPorMarkup,
  quantidadeDoTexto,
  reais,
  reaisParaCentavos,
  subtotalCentavos,
  valorDoCampo,
} from "../src/lib/dinheiro";
import { parseProdutosCsv } from "../src/lib/csv-produtos-import";
import { quantidadeDoSegmento } from "../src/lib/balanca";
import { calcularPagamentos } from "../src/lib/pagamentos";
import { caixaValorSchema, pagamentoSchema, produtoCreateSchema, vendaCreateSchema } from "../src/lib/validators";

/** Gerador determinístico: uma falha é sempre reproduzível. */
function sorteio(semente: number) {
  return (minimo: number, maximo: number) => {
    semente = (Math.imul(semente, 1_103_515_245) + 12_345) & 0x7fffffff;
    return minimo + (semente % (maximo - minimo + 1));
  };
}

test("texto digitado vira centavos pelos dígitos", () => {
  for (const [texto, centavos] of [
    ["0,01", 1], ["89,90", 8_990], ["89.9", 8_990], ["2.50", 250], ["1.234,56", 123_456],
    ["1.234", 123_400], ["R$ 10", 1_000], ["1,005", NaN], ["", NaN], ["abc", NaN], ["-1", NaN],
  ] as const)
    assert.equal(reaisParaCentavos(texto), centavos, texto);
  assert.equal(valorDoCampo(""), 0);
  assert.equal(valorDoCampo("2.50"), 2.5);
  assert.throws(() => valorDoCampo("dez"), /valor válido/);
  assert.equal(centavosParaCampo(123_456), "1234,56");
});

test("todo valor de 0,00 a 9.999,99 vai e volta sem perda", () => {
  for (let c = 0; c <= 999_999; c++)
    if (centavosDeNumero(reais(c)) !== c || centavosDeNumero(Number((c / 100).toFixed(2))) !== c)
      assert.fail(`centavos ${c}`);
  assert.equal(centavosDeNumero(9_999_999.99), 999_999_999);
  assert.equal(centavosDeNumero(0.1 + 0.2), 30);
  assert.ok(Number.isNaN(centavosDeNumero(1.005)));
});

test("subtotal: meio centavo para cima, em qualquer peso", () => {
  assert.equal(subtotalCentavos(3_290, 0.305), 1_003); // 1003,45
  assert.equal(subtotalCentavos(1_001, 0.5), 501); // 500,5
  assert.equal(subtotalCentavos(1, 0.499), 0);
  assert.equal(subtotalCentavos(1, 0.5), 1);
  assert.equal(subtotalCentavos(999_999_999, 1_000_000), 999_999_999_000_000);
  assert.equal(normalizarQuantidade(0.1 + 0.2), 0.3);
  assert.equal(milesimos(1.005), 1_005);
});

test("cestas aleatórias: o cálculo novo só difere do antigo no meio centavo exato", () => {
  const entre = sorteio(20_261_228);
  let diferentes = 0;
  for (let n = 0; n < 200_000; n++) {
    const preco = entre(1, 50_000);
    const gramas = entre(1, 20_000);
    const novo = subtotalCentavos(preco, gramas / 1000);
    const antigo = Math.round((preco / 100) * (gramas / 1000) * 100);
    if (novo !== antigo) {
      diferentes++;
      assert.equal((preco * gramas) % 1000, 500, `${preco} x ${gramas}`);
      assert.equal(novo - antigo, 1);
    }
  }
  assert.ok(diferentes < 200, `${diferentes} diferenças`);
});

test("pagamentos aleatórios: recebido = total + troco, e troco só sai do dinheiro", () => {
  const entre = sorteio(7);
  const formas = ["DINHEIRO", "PIX", "CREDITO", "DEBITO", "OUTROS"];
  for (let n = 0; n < 50_000; n++) {
    const total = entre(1, 100_000);
    const pagamentos = Array.from({ length: entre(1, 5) }, () => ({
      formaPagamento: formas[entre(0, 4)],
      valorCentavos: entre(1, 60_000),
    }));
    const r = calcularPagamentos(total, pagamentos);
    assert.equal(r.suficiente, r.restanteCentavos === 0);
    assert.equal(r.pagoCentavos + r.restanteCentavos, total + r.excedenteCentavos);
    if (r.suficiente && r.excedenteValido) {
      assert.equal(r.pagoCentavos, total + r.trocoCentavos);
      assert.ok(r.trocoCentavos <= r.dinheiroCentavos);
    }
  }
});

test("média e markup arredondam meio centavo para cima", () => {
  assert.equal(mediaCentavos(1_001, 2), 501);
  assert.equal(mediaCentavos(100, 3), 33);
  assert.equal(mediaCentavos(0, 0), 0);
  assert.equal(precoPorMarkup(1_000, 30), 1_300);
  assert.equal(precoPorMarkup(105, 50), 158); // 157,5
});

test("gravação nos dois formatos e resposta das APIs em reais", () => {
  assert.deepEqual(gravarCentavos({ total: 1_050, troco: 0 }), {
    total: 10.5, totalCentavos: 1_050, troco: 0, trocoCentavos: 0,
  });
  assert.deepEqual(gravarCentavos({ diferenca: null }), { diferenca: null, diferencaCentavos: null });
  assert.throws(() => gravarCentavos({ total: 10.5 }), /inválido/);
  assert.throws(() => gravarCentavos({ total: 2_147_483_648 }), /inválido/);
  const data = new Date();
  assert.deepEqual(
    emReais({ id: "v", createdAt: data, total: 99, totalCentavos: 1_050, diferencaCentavos: null, itens: [{ quantidade: 0.305, subtotalCentavos: 1 }] }),
    { id: "v", createdAt: data, total: 10.5, diferenca: null, itens: [{ quantidade: 0.305, subtotal: 0.01 }] },
  );
});

test("entradas da API: reais viram centavos; terceira casa, texto e excesso são recusados", () => {
  assert.deepEqual(pagamentoSchema.parse({ formaPagamento: "PIX", valor: 10.01 }), { formaPagamento: "PIX", valorCentavos: 1_001 });
  assert.equal(caixaValorSchema.parse({ valor: "12.5" }).valor, 1_250);
  for (const valor of [1.005, -1, 0, 10_000_000, NaN, "1,5", "1e3", true, null, [5]])
    assert.equal(pagamentoSchema.safeParse({ formaPagamento: "PIX", valor }).success, false, String(valor));
  const produto = produtoCreateSchema.parse({ nome: "x", codigo: "1", precoCusto: 0.1, precoVenda: 0.3, estoqueAtual: 0.1 + 0.2 });
  assert.deepEqual([produto.precoCusto, produto.precoVenda, produto.estoqueAtual], [10, 30, 0.3]);
  assert.equal(vendaCreateSchema.safeParse({ itens: [{ produtoId: "a", quantidade: 0.0001 }], pagamentos: [{ formaPagamento: "PIX", valor: 1 }] }).success, false);
});

test("planilhas e balança", () => {
  for (const [texto, centavos] of [["1,005", 101], ["1.005", 101], ["1.234,5", 123_450], ["R$ 2", 200], [",5", 50], ["0", 0], ["", NaN], ["-1", NaN], ["99999999", NaN]] as const)
    assert.equal(centavosDePlanilha(texto), centavos, texto);
  const { rows } = parseProdutosCsv('Código,Nome,Custo,Preço\n1,Queijo,"28,90",45.00\n2,Ruim,x,1\n');
  assert.deepEqual(rows.map((r) => [r.codigo, r.precoCustoCentavos, r.precoVendaCentavos]), [["1", 2_890, 4_500]]);
  for (const [texto, quantidade] of [["1,5", 1.5], ["7.5", 7.5], ["1.500", 1_500], ["-2,5", -2.5], ["1,", 1], ["x", NaN], ["", NaN]] as const)
    assert.equal(quantidadeDoTexto(texto), quantidade, texto);
  const cfg = {
    tamanhoCodigoBarras: 13, prefixoIdentificacao: "2", codigoProdutoInicio: 2, codigoProdutoFim: 6,
    pesoValorInicio: 7, pesoValorFim: 12, contemTipo: "VALOR", casasDecimais: 2,
  } as Parameters<typeof quantidadeDoSegmento>[0];
  assert.equal(quantidadeDoSegmento(cfg, "2100010016000", 3_200), 0.5);
  assert.equal(quantidadeDoSegmento({ ...cfg, contemTipo: "PESO", casasDecimais: 3 }, "2100010003050", 3_200), 0.305);
});
