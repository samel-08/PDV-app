import { NextResponse } from "next/server";
import { z } from "zod";
import { CARGOS } from "@/lib/tenant-context";
import { tenantRoute } from "@/lib/tenant-route";
import { alterarPropriaSenha } from "@/lib/plataforma/funcionarios";
import { contextoDaSessao } from "../../funcionarios/contexto";

const schema = z.object({
  senhaAtual: z.string().min(1).max(256),
  novaSenha: z.string().max(256),
});

/**
 * Troca da própria senha, para qualquer cargo. Exige a senha atual e encerra
 * as outras sessões do usuário. Liberada com a licença restrita.
 */
export async function POST(req: Request) {
  return tenantRoute(req, CARGOS, async () => {
    const entrada = schema.parse(await req.json());
    return NextResponse.json(await alterarPropriaSenha(contextoDaSessao(req), entrada));
  });
}
export const runtime = "nodejs";
