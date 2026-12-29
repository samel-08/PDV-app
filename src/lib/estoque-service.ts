import { milesimos, normalizarQuantidade } from "@/lib/dinheiro";
import { quantidadeParaCampo } from "@/lib/numero";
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

/** O saldo mudou entre a leitura na tela e o envio. Leva o saldo atual para a tela se corrigir. */
export class EstoqueAlteradoError extends AccessError {
  constructor(
    anterior: number,
    readonly estoqueAtual: number,
  ) {
    super(
      `O estoque mudou enquanto esta tela estava aberta: era ${quantidadeParaCampo(anterior)} e agora é ${quantidadeParaCampo(estoqueAtual)}. Nada foi salvo. Confira o saldo e tente de novo.`,
      409,
      "ESTOQUE_ALTERADO",
    );
  }
}

/**
 * Antes de gravar um saldo absoluto: ele ainda é o que a pessoa viu? Deve rodar
 * depois de `travarProduto`, na mesma transação da gravação. Compara o saldo, e
 * não `updatedAt`, para que mudar só o preço nunca conflite com uma venda.
 */
export function conferirSaldoLido(produto: { estoqueAtual: number }, lido: number | null | undefined) {
  if (lido === undefined || lido === null)
    throw new AccessError("Atualize a página e tente de novo: faltou o saldo que estava na tela.", 400);
  if (milesimos(produto.estoqueAtual) !== milesimos(lido))
    throw new EstoqueAlteradoError(lido, normalizarQuantidade(produto.estoqueAtual));
}

/** Corpo de erro das rotas que gravam saldo; no conflito, inclui código e saldo atual. */
export function detalhesDoConflito(e: unknown) {
  return e instanceof EstoqueAlteradoError ? { codigo: e.codigo, estoqueAtual: e.estoqueAtual } : {};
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
