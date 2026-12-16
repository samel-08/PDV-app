import { NextResponse } from "next/server";
import { ADMINS, tenantRoute } from "@/lib/tenant-route";
import { gerarLinkSenha } from "@/lib/plataforma/funcionarios";
import { contextoDaSessao, origemDosLinks } from "../../contexto";

type Ctx = { params: Promise<{ id: string }> };

/** Gera um link de senha de uso único para o funcionário (24 horas; convite pendente: 72 horas). */
export async function POST(req: Request, ctx: Ctx) {
  return tenantRoute(req, ADMINS, async () => {
    const { id } = await ctx.params;
    return NextResponse.json(await gerarLinkSenha(contextoDaSessao(req), id, origemDosLinks(req)));
  });
}
export const runtime = "nodejs";
