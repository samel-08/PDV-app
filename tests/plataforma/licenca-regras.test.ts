import assert from "node:assert/strict";
import test from "node:test";
import {
  avaliarLicenca,
  avisoDeVencimento,
  calcularRenovacao,
  configLicenca,
  diasCivisAte,
  fimDoDia,
  normalizarStatus,
  type ConfigLicenca,
} from "../../src/lib/plataforma/licenca-regras";

const padrao: ConfigLicenca = { avisoDias: 3, toleranciaDias: 0, exigirLicenca: false };
const comTolerancia: ConfigLicenca = { ...padrao, toleranciaDias: 2 };
// Vencimento: fim do dia 20/01/2027 em São Paulo.
const vence = new Date("2027-01-20T23:59:59.999-03:00");
const em = (iso: string) => new Date(iso);
const licenca = (status = "ATIVA") => ({ status, expiraEm: vence, planoNome: "Completo" });

test("configuração: padrão de 3 dias de aviso, sem tolerância e sem exigir licença", () => {
  assert.deepEqual(configLicenca({}), padrao);
  assert.deepEqual(
    configLicenca({
      PDV_LICENCA_AVISO_DIAS: "5",
      PDV_LICENCA_TOLERANCIA_DIAS: "2",
      PDV_LICENCA_OBRIGATORIA: "true",
    }),
    { avisoDias: 5, toleranciaDias: 2, exigirLicenca: true },
  );
  // Valores inválidos voltam ao padrão, nunca ampliam o acesso.
  assert.deepEqual(
    configLicenca({ PDV_LICENCA_AVISO_DIAS: "-1", PDV_LICENCA_TOLERANCIA_DIAS: "abc" }),
    padrao,
  );
  assert.equal(configLicenca({ PDV_LICENCA_TOLERANCIA_DIAS: "1.5" }).toleranciaDias, 0);
});

test("ativa, a vencer (3 dias), vence hoje e vencida no dia seguinte", () => {
  const ativa = avaliarLicenca(licenca(), em("2027-01-10T12:00:00-03:00"), padrao);
  assert.equal(ativa.estado, "ATIVA");
  assert.equal(ativa.restrita, false);
  assert.equal(ativa.mensagem, "");
  assert.equal(ativa.diasRestantes, 11);

  const aviso = avaliarLicenca(licenca(), em("2027-01-18T00:00:00-03:00"), padrao);
  assert.equal(aviso.estado, "A_VENCER");
  assert.equal(aviso.restrita, false);
  assert.match(aviso.mensagem, /vence em 20\/01\/2027/);
  // Fora da janela de aviso:
  assert.equal(
    avaliarLicenca(licenca(), em("2027-01-17T23:00:00-03:00"), padrao).estado,
    "ATIVA",
  );

  const hoje = avaliarLicenca(licenca(), em("2027-01-20T23:00:00-03:00"), padrao);
  assert.equal(hoje.estado, "A_VENCER");
  assert.match(hoje.mensagem, /vence hoje/);

  const vencida = avaliarLicenca(licenca(), em("2027-01-21T00:00:01-03:00"), padrao);
  assert.equal(vencida.estado, "VENCIDA");
  assert.equal(vencida.restrita, true);
  assert.match(vencida.mensagem, /fechar o caixa/);
});

test("tolerância configurável mantém a operação até o fim do prazo", () => {
  const tolerancia = avaliarLicenca(licenca(), em("2027-01-22T10:00:00-03:00"), comTolerancia);
  assert.equal(tolerancia.estado, "EM_TOLERANCIA");
  assert.equal(tolerancia.restrita, false);
  assert.match(tolerancia.mensagem, /liberado até 22\/01\/2027/);
  const depois = avaliarLicenca(licenca(), em("2027-01-23T00:00:01-03:00"), comTolerancia);
  assert.equal(depois.estado, "VENCIDA");
  assert.equal(depois.restrita, true);
});

test("suspensa e cancelada restringem mesmo dentro da validade; status antigo é normalizado", () => {
  const antes = em("2027-01-10T12:00:00-03:00");
  assert.deepEqual(
    [avaliarLicenca(licenca("SUSPENSA"), antes, padrao).estado, avaliarLicenca(licenca("SUSPENSA"), antes, padrao).restrita],
    ["SUSPENSA", true],
  );
  assert.equal(avaliarLicenca(licenca("BLOQUEADA"), antes, padrao).estado, "SUSPENSA");
  assert.equal(avaliarLicenca(licenca("CANCELADA"), antes, padrao).restrita, true);
  // VENCIDA gravada por versões antigas: decide a data.
  assert.equal(avaliarLicenca(licenca("VENCIDA"), antes, padrao).estado, "ATIVA");
  // Status desconhecido é fail-closed.
  assert.equal(normalizarStatus("QUALQUER"), "SUSPENSA");
});

test("sem licença: liberado por padrão (instalações atuais); restrito se exigido", () => {
  const livre = avaliarLicenca(null, new Date(), padrao);
  assert.equal(livre.estado, "SEM_LICENCA");
  assert.equal(livre.restrita, false);
  assert.equal(livre.mensagem, "");
  const exigida = avaliarLicenca(null, new Date(), { ...padrao, exigirLicenca: true });
  assert.equal(exigida.restrita, true);
  assert.match(exigida.mensagem, /não tem assinatura/);
});

test("renovação mantém o aniversário até o fim da tolerância e conta de hoje depois", () => {
  const antes = calcularRenovacao(vence, 30, em("2027-01-15T10:00:00-03:00"), padrao);
  assert.equal(antes.base, "VENCIMENTO");
  assert.equal(antes.expiraEm.toISOString(), em("2027-02-19T23:59:59.999-03:00").toISOString());

  const naTolerancia = calcularRenovacao(vence, 30, em("2027-01-22T10:00:00-03:00"), comTolerancia);
  assert.equal(naTolerancia.base, "VENCIMENTO");

  const depois = calcularRenovacao(vence, 30, em("2027-02-01T10:00:00-03:00"), padrao);
  assert.equal(depois.base, "HOJE");
  assert.equal(depois.expiraEm.toISOString(), em("2027-03-03T23:59:59.999-03:00").toISOString());

  assert.throws(() => calcularRenovacao(vence, 0, new Date(), padrao), RangeError);
  assert.throws(() => calcularRenovacao(vence, 367, new Date(), padrao), RangeError);
  assert.throws(() => calcularRenovacao(vence, 1.5, new Date(), padrao), RangeError);
});

test("fim do dia usa o calendário de São Paulo, inclusive perto da meia-noite UTC", () => {
  // 01:30 UTC de 21/01 ainda é 20/01 em São Paulo.
  assert.equal(
    fimDoDia(new Date("2027-01-21T01:30:00Z")).toISOString(),
    "2027-01-21T02:59:59.999Z",
  );
});

test("avisos: três dias civis antes, no dia do vencimento e depois do atraso", () => {
  const l = { id: "lic1", status: "ATIVA", expiraEm: vence };
  const tipo = (iso: string, config = padrao) => avisoDeVencimento(l, em(iso), config)?.tipo ?? null;
  // 20/01 é o vencimento (São Paulo). 16/01 à noite ainda é cedo; 17/01 já é "3 dias antes".
  assert.equal(tipo("2027-01-16T23:59:00-03:00"), null);
  assert.equal(tipo("2027-01-17T00:00:00-03:00"), "LICENCA_ANTECEDENCIA");
  assert.equal(tipo("2027-01-19T23:00:00-03:00"), "LICENCA_ANTECEDENCIA");
  assert.equal(tipo("2027-01-20T00:00:00-03:00"), "LICENCA_VENCIMENTO");
  assert.equal(tipo("2027-01-20T23:59:59-03:00"), "LICENCA_VENCIMENTO");
  assert.equal(tipo("2027-01-21T00:00:00-03:00"), "LICENCA_ATRASO");
  assert.equal(tipo("2027-03-01T12:00:00-03:00"), "LICENCA_ATRASO");
  // Perto da meia-noite UTC o dia civil é o de São Paulo.
  assert.equal(tipo("2027-01-20T01:30:00Z"), "LICENCA_ANTECEDENCIA");
  assert.equal(tipo("2027-01-20T03:30:00Z"), "LICENCA_VENCIMENTO");
  // Antecedência configurável; 0 desliga só o aviso antecipado.
  assert.equal(tipo("2027-01-13T10:00:00-03:00", { ...padrao, avisoDias: 7 }), "LICENCA_ANTECEDENCIA");
  assert.equal(tipo("2027-01-19T10:00:00-03:00", { ...padrao, avisoDias: 0 }), null);
  assert.equal(tipo("2027-01-20T10:00:00-03:00", { ...padrao, avisoDias: 0 }), "LICENCA_VENCIMENTO");
  assert.equal(diasCivisAte(vence, em("2027-01-17T00:00:00-03:00")), 3);
  assert.equal(diasCivisAte(vence, em("2027-01-22T09:00:00-03:00")), -2);
});

test("avisos: chave única por tipo e período, textos com datas absolutas e tolerância", () => {
  const l = { id: "lic1", status: "ATIVA", expiraEm: vence };
  const a = avisoDeVencimento(l, em("2027-01-18T08:00:00-03:00"), padrao);
  const b = avisoDeVencimento(l, em("2027-01-19T18:00:00-03:00"), padrao);
  assert.equal(a?.chave, "LICENCA_ANTECEDENCIA:lic1:2027-01-20");
  assert.equal(a?.chave, b?.chave, "mesmo período: mesmo aviso");
  assert.match(a?.titulo ?? "", /20\/01\/2027/);
  // Renovação muda o vencimento e, com ele, o período.
  const renovada = avisoDeVencimento({ ...l, expiraEm: new Date("2027-02-19T23:59:59.999-03:00") }, em("2027-02-17T08:00:00-03:00"), padrao);
  assert.equal(renovada?.chave, "LICENCA_ANTECEDENCIA:lic1:2027-02-19");
  const tolerancia = avisoDeVencimento(l, em("2027-01-21T10:00:00-03:00"), comTolerancia);
  assert.match(tolerancia?.mensagem ?? "", /continua liberado até 22\/01\/2027/);
  const bloqueada = avisoDeVencimento(l, em("2027-01-21T10:00:00-03:00"), padrao);
  assert.match(bloqueada?.mensagem ?? "", /bloqueadas até a confirmação do pagamento/);
  // Suspensa, cancelada ou sem licença: não é aviso de pagamento.
  for (const status of ["SUSPENSA", "CANCELADA", "BLOQUEADA"])
    assert.equal(avisoDeVencimento({ ...l, status }, em("2027-01-20T10:00:00-03:00"), padrao), null);
  assert.equal(avisoDeVencimento(null, em("2027-01-20T10:00:00-03:00"), padrao), null);
});
