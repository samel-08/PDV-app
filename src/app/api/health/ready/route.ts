import { NextResponse } from "next/server";
import { verificarProntidao } from "@/lib/plataforma/saude";

/**
 * Readiness: banco acessível, schema na versão esperada e configuração mínima de
 * produção. 503 enquanto algo falhar; itens só como ok/falha.
 */
export async function GET() {
  const { pronto, verificacoes } = await verificarProntidao();
  return NextResponse.json(
    { status: pronto ? "ok" : "indisponivel", verificacoes },
    { status: pronto ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
