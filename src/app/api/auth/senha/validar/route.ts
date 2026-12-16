import { NextResponse } from "next/server";
import { z } from "zod";
import { ipCliente } from "@/lib/ip-cliente";
import { LIMITES, registrarTentativa } from "@/lib/plataforma/limites";
import { consultarToken } from "@/lib/plataforma/senha-tokens";
import { assertOrigin } from "@/lib/tenant-route";
import { muitasTentativas, respostaDeErro, SEM_CACHE } from "../resposta";

export const runtime = "nodejs";
const schema = z.object({ token: z.string().max(200) });

/** Confere o link sem consumi-lo (POST: o token não vai para a URL nem para logs). */
export async function POST(req: Request) {
  try {
    assertOrigin(req);
    const { token } = schema.parse(await req.json());
    const limite = await registrarTentativa(LIMITES.usarLinkSenha(ipCliente(req)));
    if (limite.bloqueado) return muitasTentativas(limite.retryAfterSec);
    const dados = await consultarToken(token);
    return NextResponse.json(
      dados
        ? { valido: true, finalidade: dados.finalidade, login: dados.login, nome: dados.nome, expiraEm: dados.expiraEm }
        : { valido: false },
      { headers: SEM_CACHE },
    );
  } catch (error) {
    return respostaDeErro(error);
  }
}
