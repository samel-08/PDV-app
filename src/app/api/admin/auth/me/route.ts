import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/plataforma/admin-route";
import { segundoFatorObrigatorio } from "@/lib/plataforma/segundo-fator";

export async function GET(req: Request) {
  return adminRoute(req, async (admin) =>
    NextResponse.json({
      nome: admin.nome,
      email: admin.email,
      segundoFator: { ativo: admin.segundoFatorAtivo, obrigatorio: segundoFatorObrigatorio() },
    }),
  );
}
