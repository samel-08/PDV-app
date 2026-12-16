import { NextResponse } from "next/server";
import { z } from "zod";
import { ADMINS, tenantRoute } from "@/lib/tenant-route";
import { alterarFuncionario, CARGOS } from "@/lib/plataforma/funcionarios";
import { contextoDaSessao } from "../contexto";

type Ctx = { params: Promise<{ id: string }> };
const alteracaoSchema = z
  .object({ nome: z.string().max(200).optional(), cargo: z.enum(CARGOS).optional() })
  .refine((v) => v.nome !== undefined || v.cargo !== undefined, "Nada para alterar.");

/** Nome e cargo. Mudança de cargo encerra as sessões do funcionário. */
export async function PATCH(req: Request, ctx: Ctx) {
  return tenantRoute(req, ADMINS, async () => {
    const { id } = await ctx.params;
    const entrada = alteracaoSchema.parse(await req.json());
    return NextResponse.json(await alterarFuncionario(contextoDaSessao(req), id, entrada));
  });
}
export const runtime = "nodejs";
