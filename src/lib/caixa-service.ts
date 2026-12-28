import { prisma } from "@/lib/db";
import { AccessError } from "@/lib/tenant-context";

export const MOV_TIPO = {
  ABERTURA: "ABERTURA",
  VENDA: "VENDA",
  SANGRIA: "SANGRIA",
  REFORCO: "REFORCO",
  FECHAMENTO: "FECHAMENTO",
} as const;

/**
 * Trava a linha da sessão (atualização condicional sem efeito) e confirma que
 * ela segue aberta. No PostgreSQL (READ COMMITTED) isso serializa vendas,
 * sangrias, reforços e o fechamento do mesmo caixa; no SQLite a escrita já é
 * serializada e a chamada é inofensiva.
 */
export async function travarCaixaAberto(
  tx: Pick<typeof prisma, "caixaSessao">,
  caixaSessaoId: string,
) {
  const { count } = await tx.caixaSessao.updateMany({
    where: { id: caixaSessaoId, status: "ABERTO" },
    data: { status: "ABERTO" },
  });
  if (count !== 1)
    throw new AccessError(
      "O caixa foi fechado durante a operação. Abra o caixa novamente.",
      409,
    );
}

export async function getCaixaAberto() {
  return prisma.caixaSessao.findFirst({
    where: { status: "ABERTO" },
    orderBy: { abertoEm: "desc" },
  });
}

/** Saldo da sessão em centavos. */
export async function calcularSaldoSessao(caixaSessaoId: string): Promise<number> {
  const agg = await prisma.movimentacaoCaixa.aggregate({
    where: { caixaSessaoId },
    _sum: { valorCentavos: true },
  });
  return agg._sum.valorCentavos ?? 0;
}

/** Entradas e saídas da sessão em centavos. */
export async function totaisMovimentacao(caixaSessaoId: string) {
  const rows = await prisma.movimentacaoCaixa.findMany({
    where: { caixaSessaoId },
    select: { valorCentavos: true },
  });
  let entradas = 0;
  let saidas = 0;
  for (const r of rows) {
    if (r.valorCentavos >= 0) entradas += r.valorCentavos;
    else saidas -= r.valorCentavos;
  }
  return { entradas, saidas };
}
