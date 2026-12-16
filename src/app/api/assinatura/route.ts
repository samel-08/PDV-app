import { NextResponse } from "next/server";
import { empresaId, tenantContext } from "@/lib/tenant-context";
import { ADMINS, tenantRoute } from "@/lib/tenant-route";
import { resumoAssinatura } from "@/lib/plataforma/assinatura-lojista";

/**
 * Situação da assinatura da própria empresa (somente ADMINISTRADOR). Apenas
 * leitura: o status da cobrança muda exclusivamente pelo evento do provedor.
 */
export async function GET(req: Request) {
  return tenantRoute(req, ADMINS, async () =>
    NextResponse.json(
      await resumoAssinatura(empresaId(), tenantContext().licenca ?? null),
      { headers: { "Cache-Control": "no-store" } },
    ),
  );
}
export const runtime = "nodejs";
