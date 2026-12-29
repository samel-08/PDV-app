/** Exportação de vendas em CSV para Excel em português (separador ";" e vírgula decimal). */
import { centavosParaCampo } from "@/lib/dinheiro";
import { diaNoFuso, FUSO_RELATORIO } from "@/lib/horarios-pico";

const DIA_MS = 86_400_000;

function diaValido(dia: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(dia) &&
    new Date(`${dia}T00:00:00Z`).toISOString().slice(0, 10) === dia
  );
}

/** Dias civis em São Paulo, de 1 a 366 dias. Sem datas: últimos 31 dias. */
export function periodoExportacao(
  inicio: string | null,
  fim: string | null,
  agora = new Date(),
) {
  const ultimo = fim || diaNoFuso(agora);
  const primeiro =
    inicio || diaNoFuso(new Date(Date.parse(`${ultimo}T12:00:00-03:00`) - 30 * DIA_MS));
  if (!diaValido(primeiro) || !diaValido(ultimo)) throw new Error("Informe datas válidas.");
  const gte = new Date(`${primeiro}T00:00:00-03:00`);
  const lt = new Date(Date.parse(`${ultimo}T00:00:00-03:00`) + DIA_MS);
  if (lt <= gte || lt.getTime() - gte.getTime() > 366 * DIA_MS)
    throw new Error("Escolha um período de 1 a 366 dias.");
  return { inicio: primeiro, fim: ultimo, gte, lt };
}

/** Aspas quando necessário e neutralização de fórmulas (=, +, -, @) no Excel. */
export function celulaCsv(valor: string) {
  const seguro = /^[=+\-@\t\r]/.test(valor) ? `'${valor}` : valor;
  return /[";\n\r]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro;
}

const dataHora = new Intl.DateTimeFormat("pt-BR", {
  timeZone: FUSO_RELATORIO,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

type VendaExportada = {
  numero: number;
  createdAt: Date;
  status: string;
  totalCentavos: number;
  formaPagamento: string;
  valorRecebidoCentavos: number;
  trocoCentavos: number;
  pagamentos: { formaPagamento: string; valorCentavos: number }[];
};

export function csvVendas(vendas: VendaExportada[]) {
  const linhas = [
    ["Número", "Data e hora", "Status", "Total", "Forma de pagamento", "Valor recebido", "Troco", "Pagamentos"],
    ...vendas.map((v) => [
      String(v.numero),
      dataHora.format(v.createdAt),
      v.status,
      centavosParaCampo(v.totalCentavos),
      v.formaPagamento,
      centavosParaCampo(v.valorRecebidoCentavos),
      centavosParaCampo(v.trocoCentavos),
      v.pagamentos.map((p) => `${p.formaPagamento} ${centavosParaCampo(p.valorCentavos)}`).join(" | "),
    ]),
  ];
  // BOM para o Excel reconhecer UTF-8 (acentos).
  return "﻿" + linhas.map((l) => l.map(celulaCsv).join(";")).join("\r\n") + "\r\n";
}
