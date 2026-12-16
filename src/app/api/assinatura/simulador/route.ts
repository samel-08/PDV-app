import { NextResponse } from "next/server";
import { z } from "zod";
import { empresaId, tenantContext } from "@/lib/tenant-context";
import { ADMINS, tenantRoute } from "@/lib/tenant-route";
import { simularLojista } from "@/lib/plataforma/assinatura-lojista";

const schema = z.object({
  cobrancaId: z.string().min(1).max(64),
  acao: z.enum(["aprovar", "recusar", "expirar", "estornar"]),
});

/**
 * Sandbox local: faz o papel do provedor e envia o evento pelo mesmo caminho do
 * webhook. Responde 503 quando PDV_PAGAMENTO_SIMULADO não está ligado
 * (obrigatoriamente desligado em produção).
 */
export async function POST(req: Request) {
  return tenantRoute(req, ADMINS, async () => {
    const entrada = schema.parse(await req.json());
    return NextResponse.json(
      await simularLojista(tenantContext().usuarioId, empresaId(), entrada),
    );
  });
}
export const runtime = "nodejs";
