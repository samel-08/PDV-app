import { NextResponse } from "next/server";
import { z } from "zod";
import { empresaId, tenantContext } from "@/lib/tenant-context";
import { ADMINS, tenantRoute } from "@/lib/tenant-route";
import {
  checkoutLojista,
  METODOS_PAGAMENTO,
} from "@/lib/plataforma/assinatura-lojista";

const schema = z.object({
  metodo: z.enum(METODOS_PAGAMENTO),
  /** Gerada pelo navegador a cada intenção de pagamento (duplo clique = mesma chave). */
  chaveIdempotencia: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
});

/**
 * Inicia (ou retoma) o pagamento da mensalidade. Liberado mesmo com a licença
 * restrita (ESCRITAS_SEM_LICENCA): é o caminho para regularizar. Não libera a
 * licença: isso só acontece quando o provedor confirma pelo webhook.
 */
export async function POST(req: Request) {
  return tenantRoute(req, ADMINS, async () => {
    const entrada = schema.parse(await req.json());
    return NextResponse.json(
      await checkoutLojista(tenantContext().usuarioId, empresaId(), entrada),
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  });
}
export const runtime = "nodejs";
