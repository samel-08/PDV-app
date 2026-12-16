import { NextResponse } from "next/server";
import { z } from "zod";
import { enviarDepoisDaResposta } from "@/lib/email";
import { ipCliente } from "@/lib/ip-cliente";
import { LIMITES, registrarTentativa } from "@/lib/plataforma/limites";
import { origemDosLinks, solicitarRedefinicao } from "@/lib/plataforma/senha-tokens";
import { assertOrigin } from "@/lib/tenant-route";
import { muitasTentativas, respostaDeErro, SEM_CACHE } from "../resposta";

export const runtime = "nodejs";
const schema = z.object({ login: z.string().trim().min(1).max(254) });
/** Tempo mínimo de resposta: conta existente e inexistente demoram o mesmo. */
const RESPOSTA_MINIMA_MS = 400;
const MENSAGEM =
  "Se o login for um e-mail cadastrado e ativo, enviaremos um link para criar uma senha nova, válido por 30 minutos. Se não receber, peça um link ao administrador da sua loja.";

async function completarTempo(inicio: number) {
  const restante = RESPOSTA_MINIMA_MS - (Date.now() - inicio);
  if (restante > 0) await new Promise((resolve) => setTimeout(resolve, restante));
}

/**
 * "Esqueci minha senha". A resposta é a mesma para qualquer login (existente,
 * inexistente, bloqueado ou sem e-mail), e o e-mail sai depois da resposta.
 */
export async function POST(req: Request) {
  const inicio = Date.now();
  try {
    assertOrigin(req);
    const login = schema.parse(await req.json()).login.toLowerCase();
    const ip = ipCliente(req);
    const limite = await registrarTentativa(LIMITES.solicitarSenha(login, ip));
    if (limite.bloqueado) {
      await completarTempo(inicio);
      return muitasTentativas(limite.retryAfterSec);
    }
    const mensagem = await solicitarRedefinicao(login, origemDosLinks(req), {
      ip,
      userAgent: req.headers.get("user-agent"),
    });
    if (mensagem) enviarDepoisDaResposta(mensagem);
    await completarTempo(inicio);
    return NextResponse.json({ ok: true, mensagem: MENSAGEM }, { status: 202, headers: SEM_CACHE });
  } catch (error) {
    await completarTempo(inicio);
    return respostaDeErro(error);
  }
}
