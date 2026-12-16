import { NextResponse } from "next/server";
import { coreDb } from "@/lib/db-core";
import { adminRoute } from "@/lib/plataforma/admin-route";
import { ADMIN_COOKIE, adminCookieOptions } from "@/lib/plataforma/admin-sessao";
import { registrarAuditoria } from "@/lib/plataforma/auditoria";

export async function POST(req: Request) {
  return adminRoute(req, async (admin) => {
    await coreDb.$transaction(async (tx) => {
      await tx.sessaoAdmin.update({
        where: { id: admin.sessaoId },
        data: { revogadaEm: new Date() },
      });
      await registrarAuditoria(tx, admin, {
        acao: "ADMIN_LOGOUT",
        entidade: "SessaoAdmin",
        entidadeId: admin.sessaoId,
      });
    });
    const response = NextResponse.json({ ok: true });
    response.cookies.set(ADMIN_COOKIE, "", adminCookieOptions(0));
    return response;
  });
}
