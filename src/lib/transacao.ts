import { prisma } from "@/lib/db";
import { provedorAtual } from "@/lib/db-provedor";

export type Transacao = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** No globalThis porque cada rota do Next pode ter a própria cópia do módulo. */
const fila = globalThis as unknown as { pdvFilaEscrita?: Promise<unknown> };

/**
 * Transação de venda, caixa ou estoque.
 *
 * O SQLite aceita um escritor por vez, e o Prisma espera a vez ocupando as
 * threads de que a transação em andamento precisa: sem esta fila, vendas
 * simultâneas paravam até o tempo limite e eram recusadas. No PostgreSQL as
 * transações correm em paralelo e as travas por linha ordenam as disputas.
 */
export function transacaoOperacional<T>(
  executar: (tx: Transacao) => Promise<T>,
): Promise<T> {
  const iniciar = () => prisma.$transaction(executar, { maxWait: 10_000, timeout: 20_000 });
  if (provedorAtual() !== "sqlite") return iniciar();
  const atual = (fila.pdvFilaEscrita ?? Promise.resolve()).then(iniciar);
  fila.pdvFilaEscrita = atual.catch(() => undefined);
  return atual;
}

/** Banco ou linha ocupados além do limite: nada foi gravado e vale tentar de novo. */
export function bancoOcupado(erro: unknown): boolean {
  const { code, message } = (erro ?? {}) as { code?: string; message?: string };
  // Impasse e espera por trava do PostgreSQL podem chegar sem o código do Prisma.
  return ["P1008", "P2024", "P2028", "P2034"].includes(code ?? "") || /PostgresError \{ code: "(40P01|40001|55P03)"/.test(message ?? "");
}
