import { NextResponse } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { coreDb } from "@/lib/db-core";
import { hashPassword, verifyPassword } from "@/lib/password";
import { assertOrigin } from "@/lib/tenant-route";
import {
  ADMIN_COOKIE,
  ADMIN_SESSION_MAX_AGE_SEC,
  adminCookieOptions,
  createAdminJwt,
} from "@/lib/plataforma/admin-sessao";
import { origemCliente, respostaErro } from "@/lib/plataforma/admin-route";
import { registrarAuditoria } from "@/lib/plataforma/auditoria";

export const runtime = "nodejs";
const bodySchema = z.object({
  email: z.string().trim().min(1).max(254),
  senha: z.string().min(1).max(256),
});
const dummyHash = hashPassword(randomUUID());
const negado = () =>
  NextResponse.json(
    { error: "Login ou senha inválidos, ou acesso não permitido ao painel." },
    { status: 401, headers: { "Cache-Control": "no-store" } },
  );

/** Login exclusivo de SUPER_ADMIN. Contas de loja recebem a mesma recusa genérica. */
export async function POST(req: Request) {
  try {
    assertOrigin(req);
    const body = bodySchema.parse(await req.json());
    const email = body.email.toLowerCase();
    const throttleId = createHash("sha256").update(`admin:${email}`).digest("hex");
    const agora = new Date();
    await coreDb.loginThrottle.deleteMany({
      where: { janelaEm: { lt: new Date(agora.getTime() - 15 * 60_000) } },
    });
    const tentativa = await coreDb.loginThrottle.upsert({
      where: { id: throttleId },
      create: { id: throttleId, tentativas: 1, janelaEm: agora },
      update: { tentativas: { increment: 1 } },
    });
    if (tentativa.tentativas > 5)
      return NextResponse.json(
        { error: "Muitas tentativas. Aguarde 15 minutos." },
        { status: 429, headers: { "Retry-After": "900", "Cache-Control": "no-store" } },
      );
    const usuario = await coreDb.usuario.findUnique({ where: { email } });
    const correta = await verifyPassword(body.senha, usuario?.senhaHash ?? (await dummyHash));
    if (!correta || !usuario || usuario.status !== "ATIVO" || usuario.roleGlobal !== "SUPER_ADMIN")
      return negado();
    const sessaoId = randomUUID();
    const token = await createAdminJwt({ usuarioId: usuario.id, sessaoId });
    await coreDb.$transaction(async (tx) => {
      await tx.loginThrottle.deleteMany({ where: { id: throttleId } });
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
        { usuarioId: usuario.id, papel: "SUPER_ADMIN", ...origemCliente(req) },
        { acao: "ADMIN_LOGIN", entidade: "SessaoAdmin", entidadeId: sessaoId },
      );
    });
    const response = NextResponse.json(
      { ok: true },
      { headers: { "Cache-Control": "private, no-store" } },
    );
    response.cookies.set(ADMIN_COOKIE, token, adminCookieOptions(ADMIN_SESSION_MAX_AGE_SEC));
    return response;
  } catch (error) {
    return respostaErro(error);
  }
}
