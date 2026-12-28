import { prisma } from "@/lib/db";
import { mediaCentavos, milesimos, normalizarQuantidade, reais, subtotalCentavos } from "@/lib/dinheiro";

function startOfMonth(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0);
}

function endOfMonth(d: Date) {
  return new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999);
}

function labelPagamento(p: string) {
  if (p === "DINHEIRO") return "Dinheiro";
  if (p === "PIX") return "Pix";
  if (p === "CREDITO") return "Credito";
  if (p === "DEBITO") return "Debito";
  if (p === "OUTROS") return "Outros";
  if (p === "CARTAO") return "Cartao (legado)";
  return p;
}

/** Agrega vendas por mes em memoria apos uma unica leitura (menos round-trips ao SQLite). */
function bucketVendasPorMes(
  vendas: { createdAt: Date; totalCentavos: number }[],
  now: Date
): { key: string; label: string; total: number; qtd: number }[] {
  const meses: { key: string; label: string; total: number; qtd: number }[] = [];
  for (let offset = 0; offset <= 5; offset++) {
    const d = new Date(now.getFullYear(), now.getMonth() - (5 - offset), 1);
    const f0 = startOfMonth(d);
    const f1 = endOfMonth(d);
    const t0 = f0.getTime();
    const t1 = f1.getTime();
    let total = 0;
    let qtd = 0;
    for (const v of vendas) {
      const t = new Date(v.createdAt).getTime();
      if (t >= t0 && t <= t1) {
        total += v.totalCentavos;
        qtd += 1;
      }
    }
    meses.push({
      key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
      label: new Intl.DateTimeFormat("pt-BR", { month: "short", year: "2-digit" }).format(d),
      total: reais(total),
      qtd,
    });
  }
  return meses;
}

export type ProdutoMaisVendidoRank = {
  nome: string;
  quantidade: number;
  totalVendido: number;
};

export type ProdutoParadoRank = {
  nome: string;
  estoqueAtual: number;
  /** ISO string ou null se nunca vendeu */
  ultimaVendaEm: string | null;
};

async function buildProdutosMaisVendidos(limit: number): Promise<ProdutoMaisVendidoRank[]> {
  const itens = await prisma.itensVenda.findMany({
    where: { venda: { status: "CONCLUIDA" } },
    select: {
      quantidade: true,
      subtotalCentavos: true,
      produtoId: true,
      produto: { select: { nome: true } },
    },
  });

  if (itens.length === 0) return [];

  const map = new Map<string, { nome: string; qtd: number; total: number }>();
  for (const it of itens) {
    const cur = map.get(it.produtoId) ?? { nome: it.produto.nome, qtd: 0, total: 0 };
    cur.qtd += milesimos(it.quantidade);
    cur.total += it.subtotalCentavos;
    map.set(it.produtoId, cur);
  }

  return [...map.values()]
    .map((v) => ({
      nome: v.nome,
      quantidade: v.qtd / 1000,
      totalVendido: reais(v.total),
    }))
    .sort((a, b) => b.quantidade - a.quantidade)
    .slice(0, limit);
}

async function buildProdutosParados(limit: number, now: Date): Promise<ProdutoParadoRank[]> {
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - 30);
  cutoff.setHours(0, 0, 0, 0);

  const [produtos, itens] = await Promise.all([
    prisma.produto.findMany({
      where: { ativo: true },
      select: { id: true, nome: true, estoqueAtual: true },
      orderBy: { nome: "asc" },
    }),
    prisma.itensVenda.findMany({
      where: { venda: { status: "CONCLUIDA" } },
      select: {
        produtoId: true,
        venda: { select: { createdAt: true } },
      },
      orderBy: { venda: { createdAt: "desc" } },
    }),
  ]);

  const ultimaVendaPorProduto = new Map<string, Date>();
  for (const it of itens) {
    if (!ultimaVendaPorProduto.has(it.produtoId)) {
      ultimaVendaPorProduto.set(it.produtoId, it.venda.createdAt);
    }
  }

  const parados: ProdutoParadoRank[] = [];
  for (const p of produtos) {
    const ultima = ultimaVendaPorProduto.get(p.id);
    if (!ultima || ultima < cutoff) {
      parados.push({
        nome: p.nome,
        estoqueAtual: normalizarQuantidade(p.estoqueAtual),
        ultimaVendaEm: ultima ? ultima.toISOString() : null,
      });
    }
  }

  parados.sort((a, b) => {
    if (a.ultimaVendaEm === null && b.ultimaVendaEm === null) {
      return a.nome.localeCompare(b.nome, "pt-BR");
    }
    if (a.ultimaVendaEm === null) return -1;
    if (b.ultimaVendaEm === null) return 1;
    return new Date(a.ultimaVendaEm).getTime() - new Date(b.ultimaVendaEm).getTime();
  });

  return parados.slice(0, limit);
}

export async function getDashboardData(now = new Date()) {
  const from = startOfMonth(now);
  const to = endOfMonth(now);
  const windowStart = startOfMonth(new Date(now.getFullYear(), now.getMonth() - 5, 1));

  const [vendasMes, vendasAgg, itensMes, vendasJanela6m, produtosMaisVendidos, produtosParados] =
    await Promise.all([
    prisma.venda.findMany({
      where: { createdAt: { gte: from, lte: to }, status: "CONCLUIDA" },
      select: {
        totalCentavos: true,
        formaPagamento: true,
        trocoCentavos: true,
        createdAt: true,
        pagamentos: { select: { formaPagamento: true, valorCentavos: true } },
      },
    }),
    prisma.venda.aggregate({
      where: { status: "CONCLUIDA" },
      _count: true,
      _sum: { totalCentavos: true },
    }),
    prisma.itensVenda.findMany({
      where: { venda: { createdAt: { gte: from, lte: to }, status: "CONCLUIDA" } },
      select: {
        quantidade: true,
        precoCustoSnapshotCentavos: true,
        produtoId: true,
        subtotalCentavos: true,
        produto: { select: { nome: true } },
      },
    }),
    prisma.venda.findMany({
      where: { createdAt: { gte: windowStart, lte: to }, status: "CONCLUIDA" },
      select: { createdAt: true, totalCentavos: true },
    }),
    buildProdutosMaisVendidos(5),
    buildProdutosParados(5, now),
  ]);

  const totalMes = vendasMes.reduce((a, v) => a + v.totalCentavos, 0);
  const qtdMes = vendasMes.length;
  const ticketMedioMes = mediaCentavos(totalMes, qtdMes);

  const totalGeral = vendasAgg._sum.totalCentavos ?? 0;
  const qtdGeral = vendasAgg._count;
  const ticketMedioGeral = mediaCentavos(totalGeral, qtdGeral);

  // Receita gravada no item menos o custo arredondado pela mesma regra do subtotal:
  // o lucro fecha com o total vendido, centavo a centavo.
  const lucroMes = itensMes.reduce(
    (acc, it) =>
      acc + it.subtotalCentavos - subtotalCentavos(it.precoCustoSnapshotCentavos, it.quantidade),
    0
  );

  const byProd = new Map<string, { nome: string; qtd: number; total: number }>();
  for (const it of itensMes) {
    const cur = byProd.get(it.produtoId) ?? {
      nome: it.produto.nome,
      qtd: 0,
      total: 0,
    };
    cur.qtd += milesimos(it.quantidade);
    cur.total += it.subtotalCentavos;
    byProd.set(it.produtoId, cur);
  }
  let produtoMaisVendido: { nome: string; qtd: number } | null = null;
  for (const [, v] of byProd) {
    if (!produtoMaisVendido || v.qtd / 1000 > produtoMaisVendido.qtd) {
      produtoMaisVendido = { nome: v.nome, qtd: v.qtd / 1000 };
    }
  }

  const pagamentoMes: Record<string, number> = {};
  for (const venda of vendasMes) {
    if (venda.pagamentos.length > 0) {
      for (const pagamento of venda.pagamentos) {
        pagamentoMes[pagamento.formaPagamento] =
          (pagamentoMes[pagamento.formaPagamento] ?? 0) + pagamento.valorCentavos;
      }
      pagamentoMes.DINHEIRO = (pagamentoMes.DINHEIRO ?? 0) - venda.trocoCentavos;
    } else {
      pagamentoMes[venda.formaPagamento] = (pagamentoMes[venda.formaPagamento] ?? 0) + venda.totalCentavos;
    }
  }

  const meses = bucketVendasPorMes(vendasJanela6m, now);

  const vendasPorProduto = [...byProd.values()]
    .map((v) => ({ name: v.nome, value: reais(v.total) }))
    .sort((a, b) => b.value - a.value);

  return {
    totalMes: reais(totalMes),
    qtdMes,
    ticketMedioMes: reais(ticketMedioMes),
    ticketMedioGeral: reais(ticketMedioGeral),
    lucroMes: reais(lucroMes),
    produtoMaisVendido,
    vendasPorProduto,
    vendasMensais: meses,
    pagamentoMes: Object.entries(pagamentoMes).map(([name, value]) => ({
      name: labelPagamento(name),
      value: reais(value),
    })),
    produtosMaisVendidos,
    produtosParados,
  };
}
