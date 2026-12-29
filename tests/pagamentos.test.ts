import assert from "node:assert/strict";
import test from "node:test";
import { pagamentoSchema } from "../src/lib/validators";
import { calcularPagamentos } from "../src/lib/pagamentos";

test("um centavo a menos impede a finalização", () => {
  const resultado = calcularPagamentos(1000, [{ formaPagamento: "PIX", valorCentavos: 999 }]);
  assert.equal(resultado.suficiente, false);
  assert.equal(resultado.restanteCentavos, 1);
});
test("um centavo a mais em dinheiro gera troco", () => {
  const resultado = calcularPagamentos(1000, [{ formaPagamento: "DINHEIRO", valorCentavos: 1001 }]);
  assert.equal(resultado.trocoCentavos, 1);
  assert.equal(resultado.excedenteValido, true);
});
test("excedente em Pix sem dinheiro é recusado", () => {
  assert.equal(calcularPagamentos(1000, [{ formaPagamento: "PIX", valorCentavos: 1001 }]).excedenteValido, false);
});
test("pagamento dividido devolve apenas dinheiro disponível", () => {
  const resultado = calcularPagamentos(1000, [
    { formaPagamento: "PIX", valorCentavos: 800 }, { formaPagamento: "DINHEIRO", valorCentavos: 500 },
  ]);
  assert.equal(resultado.trocoCentavos, 300);
  assert.equal(resultado.dinheiroCentavos - resultado.trocoCentavos, 200);
  assert.equal(calcularPagamentos(1000, [
    { formaPagamento: "PIX", valorCentavos: 1001 }, { formaPagamento: "DINHEIRO", valorCentavos: 1 },
  ]).excedenteValido, false);
});
test("somar pagamentos fracionados não cria falta ou troco", () => {
  const resultado = calcularPagamentos(30, [
    { formaPagamento: "PIX", valorCentavos: 10 }, { formaPagamento: "DINHEIRO", valorCentavos: 20 },
  ]);
  assert.equal(resultado.suficiente, true);
  assert.equal(resultado.trocoCentavos, 0);
  assert.equal(resultado.restanteCentavos, 0);
});

test("pagamentos não aceitam frações menores que um centavo", () => {
  assert.equal(pagamentoSchema.safeParse({ formaPagamento: "PIX", valor: 1.005 }).success, false);
  assert.equal(pagamentoSchema.safeParse({ formaPagamento: "PIX", valor: 10.01 }).success, true);
});
