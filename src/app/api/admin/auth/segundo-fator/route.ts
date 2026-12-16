import { NextResponse } from "next/server";
import { z } from "zod";
import { coreDb } from "@/lib/db-core";
import { assertOrigin } from "@/lib/tenant-route";
import { AccessError } from "@/lib/tenant-context";
import {
  ADMIN_2FA_COOKIE,
  ADMIN_COOKIE,
  ADMIN_SESSION_MAX_AGE_SEC,
  adminCookieOptions,
  readAdmin2faJwt,
} from "@/lib/plataforma/admin-sessao";
import { lerCookie, origemCliente, respostaErro } from "@/lib/plataforma/admin-route";
import { abrirSessaoPainel } from "@/lib/plataforma/admin-login";
import { conferirSegundoFator } from "@/lib/plataforma/segundo-fator";

export const runtime = "nodejs";
const schema = z
  .object({
    codigo: z.string().trim().max(10).optional(),
    codigoRecuperacao: z.string().trim().max(20).optional(),
  })
  .refine((v) => Boolean(v.codigo) !== Boolean(v.codigoRecuperacao), "Informe um código.");

/**
 * Segunda etapa do login do painel: código do aplicativo autenticador ou um
 * código de recuperação. Só funciona com o cookie emitido pela senha correta
 * (5 minutos); limite de 5 tentativas em 15 minutos por conta.
 */
export async function POST(req: Request) {
  try {
    assertOrigin(req);
    const pendente = await readAdmin2faJwt(lerCookie(req, ADMIN_2FA_COOKIE));
    if (!pendente)
      throw new AccessError("A verificação expirou. Entre com a senha novamente.", 401, "SEGUNDA_ETAPA_EXPIRADA");
    const entrada = schema.parse(await req.json());
    const usuario = await coreDb.usuario.findUnique({ where: { id: pendente.usuarioId } });
    if (!usuario || usuario.status !== "ATIVO" || usuario.roleGlobal !== "SUPER_ADMIN")
      throw new AccessError("Acesso não permitido ao painel.", 401);
    const resultado = await conferirSegundoFator(usuario.id, entrada);
    const token = await abrirSessaoPainel(usuario, origemCliente(req), resultado.metodo);
    const response = NextResponse.json(
      { ok: true, metodo: resultado.metodo, codigosRestantes: resultado.codigosRestantes },
      { headers: { "Cache-Control": "private, no-store" } },
    );
    response.cookies.set(ADMIN_COOKIE, token, adminCookieOptions(ADMIN_SESSION_MAX_AGE_SEC));
    response.cookies.set(ADMIN_2FA_COOKIE, "", { ...adminCookieOptions(0), path: "/api/admin/auth" });
    return response;
  } catch (error) {
    return respostaErro(error);
  }
}
