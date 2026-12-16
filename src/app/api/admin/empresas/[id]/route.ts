import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/plataforma/admin-route";
import { detalharEmpresa } from "@/lib/plataforma/empresas";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  return adminRoute(req, async () => {
    const { id } = await ctx.params;
    return NextResponse.json(await detalharEmpresa(id));
  });
}
