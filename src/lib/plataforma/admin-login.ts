/**
 * Abertura da sessão do painel depois de todas as etapas do login (senha e,
 * quando ativa, a verificação em duas etapas). Zera o limite de tentativas da
 * conta, apaga sessões vencidas e audita o acesso na mesma transação.
 */
import { randomUUID } from "node:crypto";
import { coreDb } from "@/lib/db-core";
import { ADMIN_SESSION_MAX_AGE_SEC, createAdminJwt } from "@/lib/plataforma/admin-sessao";
import { registrarAuditoria } from "@/lib/plataforma/auditoria";
import { chaveLimite } from "@/lib/plataforma/limites";
import { AccessError } from "@/lib/tenant-context";

export async function abrirSessaoPainel(
  usuario: { id: string; email: string; senhaHash: string },
  origem: { ip: string | null; userAgent: string | null },
  segundoFator: "TOTP" | "RECUPERACAO" | null,
) {
  const agora = new Date();
  const sessaoId = randomUUID();
  const token = await createAdminJwt({ usuarioId: usuario.id, sessaoId });
  await coreDb.$transaction(async (tx) => {
    // A senha conferida ainda é a atual? admin:create pode tê-la trocado no meio do login.
    const { count } = await tx.usuario.updateMany({
      where: { id: usuario.id, senhaHash: usuario.senhaHash, status: "ATIVO", roleGlobal: "SUPER_ADMIN" },
      data: { updatedAt: agora },
    });
    if (count !== 1) throw new AccessError("Login ou senha inválidos, ou acesso não permitido ao painel.", 401);
    await tx.loginThrottle.deleteMany({ where: { id: chaveLimite("admin", usuario.email) } });
    await tx.sessaoAdmin.deleteMany({ where: { usuarioId: usuario.id, expiraEm: { lt: agora } } });
    await tx.sessaoAdmin.create({
      data: {
        id: sessaoId,
        usuarioId: usuario.id,
        expiraEm: new Date(agora.getTime() + ADMIN_SESSION_MAX_AGE_SEC * 1000),
      },
    });
    await registrarAuditoria(
      tx,
      { usuarioId: usuario.id, papel: "SUPER_ADMIN", ...origem },
      {
        acao: "ADMIN_LOGIN",
        entidade: "SessaoAdmin",
        entidadeId: sessaoId,
        detalhes: { segundoFator: segundoFator ?? "NAO_ATIVO" },
      },
    );
  });
  return token;
}
