import { prisma } from "@/lib/db";
import { calcularSaldoSessao } from "@/lib/caixa-service";
import { mediaCentavos, milesimos, reais } from "@/lib/dinheiro";

const FORMAS = ["DINHEIRO", "PIX", "DEBITO", "CREDITO", "OUTROS"] as const;

/** Valores em reais, prontos para a API; a soma é toda feita em centavos. */
export type CaixaRelatorio = {
  sessaoId: string;
  abertoEm: Date;
  fechadoEm: Date | string | null;
  valorInicial: number;
  totalVendido: number;
  totalSangrias: number;
  totalReforcos: number;
  saldoEsperado: number;
  saldoInformado: number | null;
  diferenca: number | null;
  totaisPorForma: Record<string, number>;
  qtdVendas: number;
  ticketMedio: number;
  maiorVenda: number;
  menorVenda: number;
  produtosMaisVendidos: { nome: string; codigo: string; quantidade: number; total: number }[];
};

function emptyTotaisPorForma(): Record<string, number> {
  return Object.fromEntries(FORMAS.map((f) => [f, 0]));
}

export async function calcularRelatorioCaixa(sessaoId: string): Promise<CaixaRelatorio | null> {
  const sessao = await prisma.caixaSessao.findUnique({
    where: { id: sessaoId },
    select: {
      id: true,
      abertoEm: true,
      fechadoEm: true,
      valorInicialCentavos: true,
      saldoFinalEsperadoCentavos: true,
      saldoFinalInformadoCentavos: true,
      diferencaCentavos: true,
    },
  });
  if (!sessao) return null;

  const [vendas, movimentacoes] = await Promise.all([
    prisma.venda.findMany({
      where: { caixaSessaoId: sessaoId, status: "CONCLUIDA" },
      orderBy: { createdAt: "asc" },
      select: {
        totalCentavos: true,
        trocoCentavos: true,
        formaPagamento: true,
        pagamentos: { select: { formaPagamento: true, valorCentavos: true } },
        itens: {
          select: {
            produtoId: true,
            quantidade: true,
            subtotalCentavos: true,
            produto: { select: { nome: true, codigo: true } },
          },
        },
      },
    }),
    prisma.movimentacaoCaixa.findMany({
      where: { caixaSessaoId: sessaoId },
      select: { tipo: true, valorCentavos: true },
    }),
  ]);

  const totaisPorForma = emptyTotaisPorForma();
  for (const venda of vendas) {
    if (venda.pagamentos.length > 0) {
      for (const p of venda.pagamentos) {
        totaisPorForma[p.formaPagamento] = (totaisPorForma[p.formaPagamento] ?? 0) + p.valorCentavos;
      }
      totaisPorForma.DINHEIRO = (totaisPorForma.DINHEIRO ?? 0) - venda.trocoCentavos;
    } else {
      totaisPorForma[venda.formaPagamento] = (totaisPorForma[venda.formaPagamento] ?? 0) + venda.totalCentavos;
    }
  }
  for (const forma of Object.keys(totaisPorForma)) {
    totaisPorForma[forma] = reais(totaisPorForma[forma] ?? 0);
  }

  let totalSangrias = 0;
  let totalReforcos = 0;
  for (const m of movimentacoes) {
    if (m.tipo === "SANGRIA") totalSangrias += Math.abs(m.valorCentavos);
    if (m.tipo === "REFORCO") totalReforcos += m.valorCentavos;
  }

  const qtdVendas = vendas.length;
  const totalVendido = vendas.reduce((a, v) => a + v.totalCentavos, 0);
  const ticketMedio = mediaCentavos(totalVendido, qtdVendas);
  const maiorVenda = vendas.reduce((a, v) => Math.max(a, v.totalCentavos), 0);
  const menorVenda = vendas.reduce((a, v) => Math.min(a, v.totalCentavos), vendas[0]?.totalCentavos ?? 0);

  const produtoMap = new Map<string, { nome: string; codigo: string; quantidade: number; total: number }>();
  for (const venda of vendas) {
    for (const item of venda.itens) {
      const current = produtoMap.get(item.produtoId) ?? {
        nome: item.produto.nome,
        codigo: item.produto.codigo,
        quantidade: 0,
        total: 0,
      };
      current.quantidade += milesimos(item.quantidade);
      current.total += item.subtotalCentavos;
      produtoMap.set(item.produtoId, current);
    }
  }

  const saldoCalculado = await calcularSaldoSessao(sessaoId);

  return {
    sessaoId: sessao.id,
    abertoEm: sessao.abertoEm,
    fechadoEm: sessao.fechadoEm,
    valorInicial: reais(sessao.valorInicialCentavos),
    totalVendido: reais(totalVendido),
    totalSangrias: reais(totalSangrias),
    totalReforcos: reais(totalReforcos),
    saldoEsperado: reais(sessao.saldoFinalEsperadoCentavos ?? saldoCalculado),
    saldoInformado:
      sessao.saldoFinalInformadoCentavos === null ? null : reais(sessao.saldoFinalInformadoCentavos),
    diferenca: sessao.diferencaCentavos === null ? null : reais(sessao.diferencaCentavos),
    totaisPorForma,
    qtdVendas,
    ticketMedio: reais(ticketMedio),
    maiorVenda: reais(maiorVenda),
    menorVenda: reais(menorVenda),
    produtosMaisVendidos: [...produtoMap.values()]
      .map((p) => ({ ...p, quantidade: p.quantidade / 1000, total: reais(p.total) }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 10),
  };
}
