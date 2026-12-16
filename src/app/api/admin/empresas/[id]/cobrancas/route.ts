import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute } from "@/lib/plataforma/admin-route";
import { criarCobranca } from "@/lib/plataforma/cobranca/servico";

type Ctx = { params: Promise<{ id: string }> };
const schema = z.object({
  planoId: z.string().min(1).max(64),
  valorCentavos: z.number().int().min(1).max(1_000_000),
  vencimento: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

/** Cobrança da mensalidade do PDV (somente provedor simulado nesta etapa). */
export async function POST(req: Request, ctx: Ctx) {
  return adminRoute(req, async (admin) => {
    const { id } = await ctx.params;
    const entrada = schema.parse(await req.json());
    const vencimento = entrada.vencimento
      ? new Date(`${entrada.vencimento}T12:00:00-03:00`)
      : undefined;
    if (vencimento && Number.isNaN(vencimento.getTime()))
      return NextResponse.json({ error: "Data de vencimento inválida." }, { status: 400 });
    const cobranca = await criarCobranca(admin, id, { ...entrada, vencimento });
    return NextResponse.json(
      { id: cobranca.id, status: cobranca.status, providerRef: cobranca.providerRef },
      { status: 201 },
    );
  });
}
