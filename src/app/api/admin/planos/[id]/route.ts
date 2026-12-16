import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/plataforma/admin-route";
import { editarPlano, editarPlanoSchema } from "@/lib/plataforma/empresas";

type Ctx = { params: Promise<{ id: string }> };

/** Altera a mensalidade de referência ou a disponibilidade do plano (auditado). */
export async function PATCH(req: Request, ctx: Ctx) {
  return adminRoute(req, async (admin) => {
    const { id } = await ctx.params;
    const entrada = editarPlanoSchema.parse(await req.json());
    return NextResponse.json(await editarPlano(admin, id, entrada));
  });
}
