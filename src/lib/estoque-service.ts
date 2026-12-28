import { normalizarQuantidade } from "@/lib/dinheiro";
import type { prisma } from "@/lib/db";
import { AccessError } from "@/lib/tenant-context";

type Transacao = Pick<typeof prisma, "produto">;

/**
 * Trava a linha do produto até o fim da transação (atualização sem efeito).
 * Vendas e ajustes simultâneos leem o saldo só depois da trava, então nenhuma
 * baixa se perde no PostgreSQL; no SQLite a escrita já é serializada.
 */
export async function travarProduto(tx: Transacao, id: string) {
  const { count } = await tx.produto.updateMany({ where: { id }, data: { estoqueAtual: { increment: 0 } } });
  return count === 1;
}

/** Soma (ou subtrai) ao saldo já travado, sempre em milésimos exatos. */
export async function movimentarSaldo(
  tx: Transacao,
  produto: { id: string; estoqueAtual: number },
  variacao: number,
  permitirNegativo: boolean,
  mensagem = "Estoque insuficiente.",
) {
  const saldo = normalizarQuantidade(produto.estoqueAtual + variacao);
  if (saldo < 0 && !permitirNegativo) throw new AccessError(mensagem, 409);
  await tx.produto.update({ where: { id: produto.id }, data: { estoqueAtual: saldo } });
  return saldo;
}
