import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute } from "@/lib/plataforma/admin-route";
import { executarAcaoLicenca } from "@/lib/plataforma/licencas";

type Ctx = { params: Promise<{ id: string }> };
const motivo = z.string().trim().min(3).max(300);
const acaoSchema = z.discriminatedUnion("acao", [
  z.object({
    acao: z.literal("atribuir"),
    planoId: z.string().min(1).max(64),
    diasIniciais: z.number().int().min(1).max(366).optional(),
  }),
  z.object({ acao: z.literal("renovar"), dias: z.number().int().min(1).max(366).optional() }),
  z.object({ acao: z.literal("suspender"), motivo }),
  z.object({ acao: z.literal("cancelar"), motivo }),
  z.object({ acao: z.literal("reativar"), motivo: motivo.optional() }),
]);

export async function POST(req: Request, ctx: Ctx) {
  return adminRoute(req, async (admin) => {
    const { id } = await ctx.params;
    const entrada = acaoSchema.parse(await req.json());
    const licenca = await executarAcaoLicenca(admin, id, entrada);
    return NextResponse.json({ id: licenca.id, status: licenca.status, expiraEm: licenca.expiraEm });
  });
}
