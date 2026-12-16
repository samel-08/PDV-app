import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute } from "@/lib/plataforma/admin-route";
import { configuracaoPlataforma, salvarConfiguracao } from "@/lib/plataforma/configuracao";

const schema = z.object({
  avisoDias: z.number().int(),
  toleranciaDias: z.number().int(),
});

/** Regras de cobrança: antecedência do aviso de vencimento e tolerância após ele. */
export async function GET(req: Request) {
  return adminRoute(req, async () => NextResponse.json(await configuracaoPlataforma()));
}

export async function PUT(req: Request) {
  return adminRoute(req, async (admin) =>
    NextResponse.json(await salvarConfiguracao(admin, schema.parse(await req.json()))),
  );
}
