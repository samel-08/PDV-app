import type { Prisma } from "@prisma/client";
import type { Cargo } from "@/lib/tenant-context";

/**
 * Quem executou: administrador da plataforma, processo automático (webhook,
 * rotinas) ou usuário da loja com o cargo que tinha no momento da ação.
 */
export type Ator = {
  usuarioId: string | null;
  papel: "SUPER_ADMIN" | "SISTEMA" | Cargo;
  ip?: string | null;
  userAgent?: string | null;
};
export const SISTEMA: Ator = { usuarioId: null, papel: "SISTEMA" };

/** Campos que nunca entram nos detalhes de auditoria. */
const SENSIVEIS = /senha|password|hash|token|secret|segredo|assinatura/i;
function limpar(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(limpar);
  if (valor instanceof Date) return valor.toISOString();
  if (!valor || typeof valor !== "object") return valor;
  return Object.fromEntries(
    Object.entries(valor)
      .filter(([chave]) => !SENSIVEIS.test(chave))
      .map(([chave, item]) => [chave, limpar(item)]),
  );
}

/** Grava na mesma transação da alteração: sem ação sem registro, nem registro sem ação. */
export async function registrarAuditoria(
  tx: Prisma.TransactionClient,
  ator: Ator,
  entrada: {
    acao: string;
    empresaId?: string | null;
    entidade?: string;
    entidadeId?: string;
    detalhes?: Record<string, unknown>;
  },
) {
  await tx.auditLog.create({
    data: {
      empresaId: entrada.empresaId ?? null,
      usuarioId: ator.usuarioId,
      createdByRole: ator.papel,
      acao: entrada.acao,
      entidade: entrada.entidade,
      entidadeId: entrada.entidadeId,
      detalhes: entrada.detalhes
        ? JSON.stringify(limpar(entrada.detalhes)).slice(0, 4000)
        : null,
      ip: ator.ip?.slice(0, 64) ?? null,
      userAgent: ator.userAgent?.slice(0, 300) ?? null,
    },
  });
}
