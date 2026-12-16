/**
 * Provedor local para testes. Não movimenta dinheiro nem chama serviços externos.
 * Habilitado apenas com PDV_PAGAMENTO_SIMULADO=true; o webhook HTTP exige ainda
 * PDV_PAGAMENTO_SIMULADO_SEGREDO (HMAC-SHA256 do corpo bruto).
 */
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { EventoPagamento, ProvedorCobranca } from "./tipos";

export const CABECALHO_ASSINATURA = "x-pdv-simulado-assinatura";

export function simulacaoHabilitada(env = process.env) {
  return env.PDV_PAGAMENTO_SIMULADO?.trim().toLowerCase() === "true";
}

function segredoWebhook(env = process.env) {
  const segredo = env.PDV_PAGAMENTO_SIMULADO_SEGREDO ?? "";
  return segredo.length >= 32 ? segredo : null;
}

export function assinarCorpoSimulado(corpo: string, segredo: string) {
  return createHmac("sha256", segredo).update(corpo).digest("hex");
}

const corpoSimulado = z.object({
  id: z.string().min(8).max(100),
  tipo: z.enum([
    "PAGAMENTO_CONFIRMADO",
    "PAGAMENTO_CANCELADO",
    "PAGAMENTO_EXPIRADO",
    "PAGAMENTO_ESTORNADO",
  ]),
  cobranca: z.string().min(8).max(100),
  valorCentavos: z.number().int().positive().optional(),
});

export const provedorSimulado: ProvedorCobranca = {
  codigo: "SIMULADO",
  metodos: ["PIX", "CARTAO"],
  async criarCobranca({ metodo }) {
    const providerRef = `sim_${randomUUID()}`;
    // Valores visivelmente fictícios: não são um BR Code nem um checkout real.
    return metodo === "PIX"
      ? {
          providerRef,
          checkoutUrl: null,
          pixCopiaECola: `SIMULADO-PIX-${providerRef}-SEM-VALOR-REAL`,
        }
      : { providerRef, checkoutUrl: null, pixCopiaECola: null };
  },
  interpretarWebhook(corpoBruto, headers): EventoPagamento {
    const segredo = segredoWebhook();
    if (!simulacaoHabilitada() || !segredo)
      throw new Error("Provedor simulado sem segredo configurado.");
    const recebida = headers.get(CABECALHO_ASSINATURA) ?? "";
    const esperada = assinarCorpoSimulado(corpoBruto, segredo);
    if (
      !/^[a-f0-9]{64}$/.test(recebida) ||
      !timingSafeEqual(Buffer.from(recebida, "hex"), Buffer.from(esperada, "hex"))
    )
      throw new Error("Assinatura inválida.");
    const corpo = corpoSimulado.parse(JSON.parse(corpoBruto));
    return {
      eventId: corpo.id,
      tipo: corpo.tipo,
      providerRef: corpo.cobranca,
      valorCentavos: corpo.valorCentavos,
      tipoOriginal: corpo.tipo,
    };
  },
};
