import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/plataforma/admin-route";
import { criarPlano, listarPlanos, novoPlanoSchema } from "@/lib/plataforma/empresas";

export async function GET(req: Request) {
  return adminRoute(req, async () => NextResponse.json(await listarPlanos()));
}

/** Plano define duração e, opcionalmente, a mensalidade usada no checkout do lojista. */
export async function POST(req: Request) {
  return adminRoute(req, async (admin) => {
    const entrada = novoPlanoSchema.parse(await req.json());
    return NextResponse.json(await criarPlano(admin, entrada), { status: 201 });
  });
}
