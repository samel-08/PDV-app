import { NextResponse } from "next/server";
import { ADMINS, tenantRoute } from "@/lib/tenant-route";
import { encerrarSessoesFuncionario } from "@/lib/plataforma/funcionarios";
import { contextoDaSessao } from "../../contexto";

type Ctx = { params: Promise<{ id: string }> };

/** Encerra as sessões abertas (na própria conta, mantém a atual). Liberado com a licença restrita. */
export async function POST(req: Request, ctx: Ctx) {
  return tenantRoute(req, ADMINS, async () => {
    const { id } = await ctx.params;
    return NextResponse.json(await encerrarSessoesFuncionario(contextoDaSessao(req), id));
  });
}
export const runtime = "nodejs";
