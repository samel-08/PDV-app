import assert from "node:assert/strict";
import test from "node:test";
import { celulaCsv, csvVendas, periodoExportacao } from "../../src/lib/exportar-vendas";

test("período de exportação usa dias de São Paulo e limita a 366 dias", () => {
  const p = periodoExportacao("2027-01-01", "2027-01-31");
  assert.equal(p.gte.toISOString(), "2027-01-01T03:00:00.000Z");
  assert.equal(p.lt.toISOString(), "2027-02-01T03:00:00.000Z");
  const padrao = periodoExportacao(null, null, new Date("2027-03-10T15:00:00Z"));
  assert.deepEqual([padrao.inicio, padrao.fim], ["2027-02-08", "2027-03-10"]);
  assert.throws(() => periodoExportacao("2027-02-30", "2027-03-01"), /datas válidas/);
  assert.throws(() => periodoExportacao("2027-03-02", "2027-03-01"), /1 a 366/);
  assert.throws(() => periodoExportacao("2025-01-01", "2027-01-01"), /1 a 366/);
});

test("CSV para Excel: separador ;, vírgula decimal, BOM e fórmulas neutralizadas", () => {
  assert.equal(celulaCsv("=HYPERLINK(1)"), "'=HYPERLINK(1)");
  assert.equal(celulaCsv("a;b"), '"a;b"');
  assert.equal(celulaCsv('diz "oi"'), '"diz ""oi"""');
  const csv = csvVendas([
    {
      numero: 7,
      createdAt: new Date("2027-01-10T15:30:00Z"),
      status: "CONCLUIDA",
      totalCentavos: 1_050,
      formaPagamento: "MULTIPLO",
      valorRecebidoCentavos: 2_000,
      trocoCentavos: 950,
      pagamentos: [
        { formaPagamento: "DINHEIRO", valorCentavos: 550 },
        { formaPagamento: "PIX", valorCentavos: 500 },
      ],
    },
  ]);
  assert.ok(csv.startsWith("﻿Número;"));
  assert.match(csv, /\r\n7;10\/01\/2027, 12:30:00;CONCLUIDA;10,50;MULTIPLO;20,00;9,50;DINHEIRO 5,50 \| PIX 5,00\r\n$/);
});
