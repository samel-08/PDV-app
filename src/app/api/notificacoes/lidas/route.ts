import { NextResponse } from "next/server";
import { z } from "zod";
import { empresaId, tenantContext } from "@/lib/tenant-context";
import { MANAGERS, tenantRoute } from "@/lib/tenant-route";
import { marcarAvisosComoLidos } from "@/lib/plataforma/notificacoes-lojista";

const schema = z.object({ ids: z.array(z.string().min(1).max(64)).max(100).optional() });

/** Marca avisos da própria empresa como lidos (todos, sem ids). Liberado com licença restrita. */
export async function POST(req: Request) {
  return tenantRoute(req, MANAGERS, async () => {
    const { ids } = schema.parse(await req.json().catch(() => ({})));
    return NextResponse.json(await marcarAvisosComoLidos(empresaId(), tenantContext().usuarioId, ids));
  });
}
export const runtime = "nodejs";
