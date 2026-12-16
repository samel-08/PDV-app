import { NextResponse } from "next/server";
import { empresaId, tenantContext } from "@/lib/tenant-context";
import { MANAGERS, tenantRoute } from "@/lib/tenant-route";
import { avisosDaEmpresa } from "@/lib/plataforma/notificacoes-lojista";

/** Avisos da empresa (gerados na consulta, sem duplicar). Leitura: liberada com licença restrita. */
export async function GET(req: Request) {
  return tenantRoute(req, MANAGERS, async () =>
    NextResponse.json(await avisosDaEmpresa(empresaId(), tenantContext().cargo)),
  );
}
export const runtime = "nodejs";
