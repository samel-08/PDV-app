import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/plataforma/admin-route";
import { estadoSegundoFator } from "@/lib/plataforma/segundo-fator";

/** Situação da verificação em duas etapas da conta do painel. */
export async function GET(req: Request) {
  return adminRoute(req, async (admin) => NextResponse.json(await estadoSegundoFator(admin.usuarioId)));
}
