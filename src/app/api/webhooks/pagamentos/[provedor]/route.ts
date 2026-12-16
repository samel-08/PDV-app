import { webhookRoute } from "@/lib/plataforma/webhook-route";

export const runtime = "nodejs";
type Ctx = { params: Promise<{ provedor: string }> };

/** Mensalidade do PDV apenas. Pagamentos das vendas do lojista não chegam aqui. */
export async function POST(req: Request, ctx: Ctx) {
  const { provedor } = await ctx.params;
  return webhookRoute(req, provedor);
}
