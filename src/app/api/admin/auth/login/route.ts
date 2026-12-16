import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { coreDb } from "@/lib/db-core";
import { hashPassword, verifyPassword } from "@/lib/password";
import { assertOrigin } from "@/lib/tenant-route";
import {
  ADMIN_2FA_COOKIE,
  ADMIN_2FA_MAX_AGE_SEC,
  ADMIN_COOKIE,
  ADMIN_SESSION_MAX_AGE_SEC,
  adminCookieOptions,
  createAdmin2faJwt,
} from "@/lib/plataforma/admin-sessao";
import { origemCliente, respostaErro } from "@/lib/plataforma/admin-route";
import { abrirSessaoPainel } from "@/lib/plataforma/admin-login";
import { LIMITES, registrarTentativa } from "@/lib/plataforma/limites";
import { ipCliente } from "@/lib/ip-cliente";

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

/**
 * Login exclusivo de SUPER_ADMIN. Contas de loja recebem a mesma recusa
 * genérica. Com a verificação em duas etapas ativa, a senha correta não abre o
 * painel: devolve { segundoFator: true } e um cookie de 5 minutos que só vale
 * em /api/admin/auth/segundo-fator.
 */
export async function POST(req: Request) {
  try {
    assertOrigin(req);
    const body = bodySchema.parse(await req.json());
    const email = body.email.toLowerCase();
    // Por conta (5 em 15 min) e por IP do cliente (20 em 15 min).
    const limite = await registrarTentativa(LIMITES.loginPainel(email, ipCliente(req)));
    if (limite.bloqueado)
      return NextResponse.json(
        { error: "Muitas tentativas. Aguarde alguns minutos e tente de novo." },
        {
          status: 429,
          headers: { "Retry-After": String(limite.retryAfterSec), "Cache-Control": "no-store" },
        },
      );
    const usuario = await coreDb.usuario.findUnique({
      where: { email },
      include: { segundoFator: { select: { ativadoEm: true } } },
    });
    const correta = await verifyPassword(body.senha, usuario?.senhaHash ?? (await dummyHash));
    if (!correta || !usuario || usuario.status !== "ATIVO" || usuario.roleGlobal !== "SUPER_ADMIN")
      return negado();
    if (usuario.segundoFator?.ativadoEm) {
      const response = NextResponse.json(
        { segundoFator: true },
        { headers: { "Cache-Control": "private, no-store" } },
      );
      response.cookies.set(ADMIN_2FA_COOKIE, await createAdmin2faJwt(usuario.id), {
        ...adminCookieOptions(ADMIN_2FA_MAX_AGE_SEC),
        path: "/api/admin/auth",
      });
      return response;
    }
    const token = await abrirSessaoPainel(usuario, origemCliente(req), null);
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
