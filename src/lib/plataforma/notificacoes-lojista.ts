/**
 * Fachada ESTREITA para /api/notificacoes: só avisos da empresa da sessão
 * (empresaId vem do tenantRoute). O link para pagar vai apenas ao
 * administrador, único cargo que acessa o checkout da mensalidade.
 */
import { coreDb } from "@/lib/db-core";
import { gerarAvisosDaEmpresa } from "@/lib/plataforma/notificacoes";
import type { Cargo } from "@/lib/tenant-context";

export async function avisosDaEmpresa(empresaId: string, cargo: Cargo) {
  await gerarAvisosDaEmpresa(empresaId);
  const [avisos, naoLidas] = await Promise.all([
    coreDb.notificacaoEmpresa.findMany({
      where: { empresaId },
      orderBy: [{ criadaEm: "desc" }, { id: "desc" }],
      take: 20,
      select: { id: true, tipo: true, titulo: true, mensagem: true, link: true, criadaEm: true, lidaEm: true },
    }),
    coreDb.notificacaoEmpresa.count({ where: { empresaId, lidaEm: null } }),
  ]);
  return {
    naoLidas,
    avisos: avisos.map((a) => ({ ...a, link: cargo === "ADMINISTRADOR" ? a.link : null })),
  };
}

export async function marcarAvisosComoLidos(empresaId: string, usuarioId: string, ids?: string[]) {
  const { count } = await coreDb.notificacaoEmpresa.updateMany({
    where: { empresaId, lidaEm: null, ...(ids ? { id: { in: ids } } : {}) },
    data: { lidaEm: new Date(), lidaPor: usuarioId },
  });
  return { marcadas: count };
}
