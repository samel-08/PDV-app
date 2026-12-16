import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/plataforma/admin-route";
import { iniciarCadastro } from "@/lib/plataforma/segundo-fator";

/** Novo segredo para o aplicativo autenticador (só vale depois de confirmado). */
export async function POST(req: Request) {
  return adminRoute(req, async (admin) => NextResponse.json(await iniciarCadastro(admin)));
}
