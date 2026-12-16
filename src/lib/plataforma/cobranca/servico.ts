/**
 * Cobranças da mensalidade do PDV: criação, confirmação idempotente e renovação.
 * Somente o provedor SIMULADO existe nesta etapa; Asaas/Mercado Pago entram
 * implementando ProvedorCobranca, sem alterar este serviço.
 */
import { randomUUID } from "node:crypto";
import { coreDb } from "@/lib/db-core";
import { AccessError } from "@/lib/tenant-context";
import { registrarAuditoria, SISTEMA, type Ator } from "@/lib/plataforma/auditoria";
import { licencaAtual, renovarNaTransacao } from "@/lib/plataforma/licencas";
import {
  DIA_MS,
  fimDoDia,
  normalizarStatus,
} from "@/lib/plataforma/licenca-regras";
import { provedorSimulado, simulacaoHabilitada } from "./simulado";
import type { EventoPagamento, ProvedorCobranca } from "./tipos";

/** Provedores habilitados nesta instalação. Desconhecido ou desligado = null. */
export function obterProvedor(codigo: string): ProvedorCobranca | null {
  if (codigo.toUpperCase() === "SIMULADO" && simulacaoHabilitada())
    return provedorSimulado;
  return null;
}

function emCentavos(valor: { toNumber(): number }) {
  return Math.round(valor.toNumber() * 100);
}

export async function criarCobranca(
  ator: Ator,
  empresaId: string,
  entrada: { planoId: string; valorCentavos: number; vencimento?: Date },
  agora = new Date(),
) {
  const provedor = obterProvedor("SIMULADO");
  if (!provedor)
    throw new AccessError(
      "Nenhum provedor de cobrança habilitado. Use PDV_PAGAMENTO_SIMULADO=true para testes locais.",
      503,
    );
  if (
    !Number.isInteger(entrada.valorCentavos) ||
    entrada.valorCentavos < 1 ||
    entrada.valorCentavos > 1_000_000
  )
    throw new AccessError("Valor inválido para a cobrança.", 400);
  const vencimento = fimDoDia(entrada.vencimento ?? new Date(agora.getTime() + 3 * DIA_MS));
  const cobranca = await coreDb.$transaction(async (tx) => {
    const empresa = await tx.empresa.findUnique({ where: { id: empresaId } });
    if (!empresa) throw new AccessError("Empresa não encontrada.", 404);
    const plano = await tx.plano.findUnique({ where: { id: entrada.planoId } });
    if (!plano) throw new AccessError("Plano não encontrado.", 404);
    const criada = await tx.cobrancaLicenca.create({
      data: {
        empresaId,
        planoId: plano.id,
        provider: provedor.codigo,
        valor: (entrada.valorCentavos / 100).toFixed(2),
        vencimento,
      },
    });
    await registrarAuditoria(tx, ator, {
      acao: "COBRANCA_CRIADA",
      empresaId,
      entidade: "CobrancaLicenca",
      entidadeId: criada.id,
      detalhes: {
        provedor: provedor.codigo,
        valorCentavos: entrada.valorCentavos,
        plano: plano.nome,
        vencimento,
      },
    });
    return criada;
  });
  // Chamada ao provedor fora da transação: não segura o banco durante rede externa.
  try {
    const externa = await provedor.criarCobranca({
      cobrancaId: cobranca.id,
      empresaId,
      valorCentavos: entrada.valorCentavos,
      vencimento,
      descricao: "Mensalidade PDV Comércio",
    });
    return await coreDb.cobrancaLicenca.update({
      where: { id: cobranca.id },
      data: { providerRef: externa.providerRef },
    });
  } catch (error) {
    await coreDb.cobrancaLicenca.update({
      where: { id: cobranca.id },
      data: { status: "CANCELADO" },
    });
    throw error;
  }
}

export type ResultadoEvento = {
  resultado: "PROCESSADO" | "DUPLICADO" | "JA_PAGA" | "IGNORADO";
  cobrancaId?: string;
  licencaRenovada?: boolean;
  erro?: string;
};

/**
 * Idempotente por (provedor, eventId): o mesmo evento nunca renova duas vezes, e
 * dois eventos para a mesma cobrança paga também não. Tudo numa transação.
 */
export async function processarEventoPagamento(
  provedor: string,
  evento: EventoPagamento,
  payloadBruto: string,
  agora = new Date(),
): Promise<ResultadoEvento> {
  try {
    return await coreDb.$transaction(async (tx) => {
      const chave = { provider: provedor, eventId: evento.eventId };
      if (await tx.webhookEvent.findUnique({ where: { provider_eventId: chave } }))
        return { resultado: "DUPLICADO" };
      const registro = await tx.webhookEvent.create({
        data: { ...chave, tipo: evento.tipoOriginal, payload: payloadBruto.slice(0, 20_000) },
      });
      const concluir = (erro?: string) =>
        tx.webhookEvent.update({
          where: { id: registro.id },
          data: erro
            ? { processado: false, erro }
            : { processado: true, erro: null, processadoEm: agora },
        });
      if (evento.tipo === "OUTRO" || !evento.providerRef) {
        await concluir();
        return { resultado: "IGNORADO" };
      }
      const cobranca = await tx.cobrancaLicenca.findUnique({
        where: {
          provider_providerRef: { provider: provedor, providerRef: evento.providerRef },
        },
      });
      if (!cobranca) {
        const erro = "Cobrança não encontrada para o evento.";
        await concluir(erro);
        return { resultado: "IGNORADO", erro };
      }
      if (evento.tipo === "PAGAMENTO_CANCELADO") {
        if (cobranca.status === "PENDENTE") {
          await tx.cobrancaLicenca.update({
            where: { id: cobranca.id },
            data: { status: "CANCELADO" },
          });
          await registrarAuditoria(tx, SISTEMA, {
            acao: "COBRANCA_CANCELADA",
            empresaId: cobranca.empresaId,
            entidade: "CobrancaLicenca",
            entidadeId: cobranca.id,
            detalhes: { provedor, eventId: evento.eventId },
          });
        }
        await concluir();
        return { resultado: "PROCESSADO", cobrancaId: cobranca.id };
      }
      if (cobranca.status === "PAGO") {
        await concluir();
        return { resultado: "JA_PAGA", cobrancaId: cobranca.id };
      }
      if (cobranca.status !== "PENDENTE") {
        // Dinheiro recebido para cobrança cancelada/expirada: conferência manual.
        const erro = `Pagamento para cobrança ${cobranca.status}; conferir manualmente.`;
        await concluir(erro);
        return { resultado: "IGNORADO", cobrancaId: cobranca.id, erro };
      }
      if (
        evento.valorCentavos !== undefined &&
        evento.valorCentavos !== emCentavos(cobranca.valor)
      ) {
        const erro = "Valor pago diferente do valor da cobrança.";
        await concluir(erro);
        return { resultado: "IGNORADO", cobrancaId: cobranca.id, erro };
      }
      await tx.cobrancaLicenca.update({
        where: { id: cobranca.id },
        data: { status: "PAGO", pagoEm: evento.pagoEm ?? agora },
      });
      await registrarAuditoria(tx, SISTEMA, {
        acao: "COBRANCA_PAGA",
        empresaId: cobranca.empresaId,
        entidade: "CobrancaLicenca",
        entidadeId: cobranca.id,
        detalhes: { provedor, eventId: evento.eventId, valorCentavos: emCentavos(cobranca.valor) },
      });
      const licenca = await licencaAtual(tx, cobranca.empresaId);
      let licencaRenovada = false;
      if (!licenca) {
        const plano = await tx.plano.findUniqueOrThrow({ where: { id: cobranca.planoId } });
        const criada = await tx.licencaEmpresa.create({
          data: {
            empresaId: cobranca.empresaId,
            planoId: plano.id,
            inicioEm: agora,
            expiraEm: fimDoDia(new Date(agora.getTime() + plano.duracaoDias * DIA_MS)),
          },
        });
        await registrarAuditoria(tx, SISTEMA, {
          acao: "LICENCA_CRIADA",
          empresaId: cobranca.empresaId,
          entidade: "LicencaEmpresa",
          entidadeId: criada.id,
          detalhes: { origem: `PAGAMENTO_${provedor}`, cobrancaId: cobranca.id },
        });
        licencaRenovada = true;
      } else if (normalizarStatus(licenca.status) === "CANCELADA") {
        await registrarAuditoria(tx, SISTEMA, {
          acao: "PAGAMENTO_SEM_RENOVACAO",
          empresaId: cobranca.empresaId,
          entidade: "CobrancaLicenca",
          entidadeId: cobranca.id,
          detalhes: { motivo: "Licença cancelada: reativação manual necessária." },
        });
      } else {
        // Suspensão é decisão administrativa: o pagamento renova as datas, mas não a remove.
        await renovarNaTransacao(
          tx,
          SISTEMA,
          cobranca.empresaId,
          { planoId: cobranca.planoId, origem: `PAGAMENTO_${provedor}`, cobrancaId: cobranca.id },
          agora,
        );
        licencaRenovada = true;
      }
      await concluir();
      return { resultado: "PROCESSADO", cobrancaId: cobranca.id, licencaRenovada };
    });
  } catch (error) {
    // Corrida entre duas entregas do mesmo evento: a segunda perde na unicidade.
    if (typeof error === "object" && error && "code" in error && error.code === "P2002")
      return { resultado: "DUPLICADO" };
    throw error;
  }
}

/** Botão do painel: confirma uma cobrança SIMULADA pelo mesmo caminho do webhook. */
export async function simularPagamento(ator: Ator, cobrancaId: string, agora = new Date()) {
  if (!simulacaoHabilitada())
    throw new AccessError("Simulação de pagamento desabilitada nesta instalação.", 503);
  const cobranca = await coreDb.cobrancaLicenca.findUnique({ where: { id: cobrancaId } });
  if (!cobranca) throw new AccessError("Cobrança não encontrada.", 404);
  if (cobranca.provider !== "SIMULADO" || !cobranca.providerRef)
    throw new AccessError("Apenas cobranças simuladas podem ser confirmadas aqui.", 409);
  const evento: EventoPagamento = {
    eventId: `sim_evt_${randomUUID()}`,
    tipo: "PAGAMENTO_CONFIRMADO",
    providerRef: cobranca.providerRef,
    valorCentavos: emCentavos(cobranca.valor),
    tipoOriginal: "PAGAMENTO_CONFIRMADO",
  };
  const resultado = await processarEventoPagamento(
    "SIMULADO",
    evento,
    JSON.stringify({ ...evento, origem: "painel" }),
    agora,
  );
  await coreDb.$transaction((tx) =>
    registrarAuditoria(tx, ator, {
      acao: "COBRANCA_PAGAMENTO_SIMULADO",
      empresaId: cobranca.empresaId,
      entidade: "CobrancaLicenca",
      entidadeId: cobranca.id,
      detalhes: { resultado: resultado.resultado, eventId: evento.eventId },
    }),
  );
  return resultado;
}
