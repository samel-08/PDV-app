/** Acesso global reservado a identidade, provisionamento e migração. Não usar em rotas operacionais. */
import { PrismaClient } from "@prisma/client";

/**
 * Colunas legadas em reais: continuam sendo gravadas até a v7, mas nunca são
 * lidas. Omitidas aqui, ler `venda.total` em vez de `venda.totalCentavos` é
 * erro de compilação.
 */
const REAIS_LEGADOS = {
  produto: { precoCusto: true, precoVenda: true },
  caixaSessao: {
    valorInicial: true,
    saldoFinalEsperado: true,
    saldoFinalInformado: true,
    diferenca: true,
  },
  venda: { total: true, valorRecebido: true, troco: true },
  itensVenda: { precoUnitario: true, precoCustoSnapshot: true, subtotal: true },
  pagamentoVenda: { valor: true },
  movimentacaoCaixa: { valor: true },
} as const;

const criar = () => new PrismaClient({ log: [], omit: REAIS_LEGADOS });
const globalDb = globalThis as unknown as { pdvCore?: ReturnType<typeof criar> };
/** Base do cliente operacional (src/lib/db.ts), com o tipo sem os reais legados. */
export const clienteOperacional = globalDb.pdvCore ?? criar();
if (process.env.NODE_ENV !== "production") globalDb.pdvCore = clienteOperacional;
/** Mesma conexão com o tipo padrão, para a camada da plataforma. */
export const coreDb = clienteOperacional as unknown as PrismaClient;
