import { NextResponse } from "next/server";
import { ADMINS, tenantRoute } from "@/lib/tenant-route";
import { reativarFuncionario } from "@/lib/plataforma/funcionarios";
import { contextoDaSessao } from "../../contexto";

type Ctx = { params: Promise<{ id: string }> };

/** Reativa o acesso nesta empresa. */
export async function POST(req: Request, ctx: Ctx) {
  return tenantRoute(req, ADMINS, async () => {
    const { id } = await ctx.params;
    return NextResponse.json(await reativarFuncionario(contextoDaSessao(req), id));
  });
}
export const runtime = "nodejs";
