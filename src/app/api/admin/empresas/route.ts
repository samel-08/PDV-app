import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/plataforma/admin-route";
import {
  criarEmpresa,
  listarEmpresas,
  novaEmpresaSchema,
} from "@/lib/plataforma/empresas";

export async function GET(req: Request) {
  return adminRoute(req, async () => NextResponse.json(await listarEmpresas()));
}

export async function POST(req: Request) {
  return adminRoute(req, async (admin) => {
    const entrada = novaEmpresaSchema.parse(await req.json());
    return NextResponse.json(await criarEmpresa(admin, entrada), { status: 201 });
  });
}
