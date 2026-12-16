import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/plataforma/admin-route";
import { simularPagamento } from "@/lib/plataforma/cobranca/servico";

type Ctx = { params: Promise<{ id: string }> };

/** Confirma uma cobrança SIMULADA pelo mesmo processamento usado pelos webhooks. */
export async function POST(req: Request, ctx: Ctx) {
  return adminRoute(req, async (admin) => {
    const { id } = await ctx.params;
    return NextResponse.json(await simularPagamento(admin, id));
  });
}
