/**
 * Entrada de webhooks de provedores da mensalidade. Sem cookie nem Origin: a
 * autenticidade vem da assinatura validada pelo provedor. Sem detalhes no erro.
 */
import { NextResponse } from "next/server";
import { obterProvedor, processarEventoPagamento } from "@/lib/plataforma/cobranca/servico";

const LIMITE_BYTES = 64 * 1024;
const json = (body: unknown, status: number) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Lê o corpo em fluxo e para no limite, mesmo sem Content-Length. */
async function lerCorpoLimitado(req: Request, limite: number): Promise<string | null> {
  if (!req.body) return "";
  const leitor = req.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.byteLength;
    if (total > limite) {
      await leitor.cancel().catch(() => undefined);
      return null;
    }
    partes.push(value);
  }
  return Buffer.concat(partes).toString("utf8");
}

export async function webhookRoute(req: Request, codigoProvedor: string): Promise<Response> {
  const provedor = obterProvedor(codigoProvedor);
  if (!provedor) return json({ error: "Provedor não disponível." }, 404);
  const tamanho = Number(req.headers.get("content-length") ?? 0);
  if (tamanho > LIMITE_BYTES) return json({ error: "Corpo muito grande." }, 413);
  const corpo = await lerCorpoLimitado(req, LIMITE_BYTES);
  if (corpo === null) return json({ error: "Corpo muito grande." }, 413);
  let evento;
  try {
    evento = provedor.interpretarWebhook(corpo, req.headers);
  } catch {
    return json({ error: "Evento não autenticado." }, 401);
  }
  try {
    const resultado = await processarEventoPagamento(provedor.codigo, evento, corpo);
    // 200 também para duplicados/ignorados: o provedor não deve reenviar sem fim.
    return json({ ok: true, resultado: resultado.resultado }, 200);
  } catch (error) {
    console.error("Falha ao processar webhook", error instanceof Error ? error.name : "Erro");
    return json({ error: "Falha temporária." }, 500);
  }
}
