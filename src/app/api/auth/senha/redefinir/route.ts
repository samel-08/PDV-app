import { NextResponse } from "next/server";
import { z } from "zod";
import { ipCliente } from "@/lib/ip-cliente";
import { LIMITES, registrarTentativa } from "@/lib/plataforma/limites";
import { redefinirComToken } from "@/lib/plataforma/senha-tokens";
import { assertOrigin } from "@/lib/tenant-route";
import { muitasTentativas, respostaDeErro, SEM_CACHE } from "../resposta";

export const runtime = "nodejs";
const schema = z.object({ token: z.string().max(200), senha: z.string().max(256) });

/**
 * Define a senha nova com um link de uso único e encerra todas as sessões do
 * usuário. Não abre sessão: a pessoa entra em seguida com a senha nova.
 */
export async function POST(req: Request) {
  try {
    assertOrigin(req);
    const entrada = schema.parse(await req.json());
    const ip = ipCliente(req);
    const limite = await registrarTentativa(LIMITES.usarLinkSenha(ip));
    if (limite.bloqueado) return muitasTentativas(limite.retryAfterSec);
    const resultado = await redefinirComToken(entrada, { ip, userAgent: req.headers.get("user-agent") });
    return NextResponse.json({ ok: true, login: resultado.login, finalidade: resultado.finalidade }, { headers: SEM_CACHE });
  } catch (error) {
    return respostaDeErro(error);
  }
}
