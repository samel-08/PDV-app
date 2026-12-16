/**
 * Contexto das rotas de funcionários e da própria conta: identidade e empresa
 * vêm da sessão validada pelo tenantRoute, nunca do corpo da requisição.
 */
import { ipCliente } from "@/lib/ip-cliente";
import { tenantContext } from "@/lib/tenant-context";
import { origemDosLinks as origemConfigurada } from "@/lib/plataforma/funcionarios";

export function contextoDaSessao(req: Request) {
  const { usuarioId, empresaId, cargo, sessaoId } = tenantContext();
  return {
    usuarioId,
    empresaId,
    cargo,
    sessaoId,
    ip: ipCliente(req),
    userAgent: req.headers.get("user-agent"),
  };
}

/** Origem dos links enviados por e-mail: APP_ORIGIN (obrigatória em produção). */
export function origemDosLinks(req: Request) {
  return origemConfigurada(req);
}
