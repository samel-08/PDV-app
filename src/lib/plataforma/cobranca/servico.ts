/**
 * Cobranças da mensalidade do PDV: checkout, confirmação idempotente, expiração,
 * cancelamento, estorno e renovação. Somente o provedor SIMULADO existe nesta
 * etapa; um provedor real entra implementando ProvedorCobranca, sem alterar
 * este serviço.
 *
 * Regra: a licença só muda por evento autenticado do provedor (webhook)
 * processado aqui; nenhuma confirmação vinda do navegador libera acesso.
 */
import { randomUUID } from "node:crypto";
import { coreDb } from "@/lib/db-core";
import { AccessError } from "@/lib/tenant-context";
import { registrarAuditoria, SISTEMA, type Ator } from "@/lib/plataforma/auditoria";
import {
  licencaAtual,
  renovarNaTransacao,
  reverterDiasNaTransacao,
} from "@/lib/plataforma/licencas";
import {
  DIA_MS,
  fimDoDia,
  normalizarStatus,
} from "@/lib/plataforma/licenca-regras";
import { provedorSimulado, simulacaoHabilitada } from "./simulado";
import type { EventoPagamento, MetodoPagamento, ProvedorCobranca } from "./tipos";

/** Provedores habilitados nesta instalação. Desconhecido ou desligado = null. */
export function obterProvedor(codigo: string): ProvedorCobranca | null {
  if (codigo.toUpperCase() === "SIMULADO" && simulacaoHabilitada())
    return provedorSimulado;
  return null;
}

/** Provedor usado nos novos checkouts (o primeiro habilitado). */
export function provedorAtivo(): ProvedorCobranca | null {
  return obterProvedor("SIMULADO");
}

function emCentavos(valor: { toNumber(): number }) {
  return Math.round(valor.toNumber() * 100);
}

export async function criarCobranca(
  ator: Ator,
  empresaId: string,
  entrada: {
    planoId: string;
    valorCentavos: number;
    vencimento?: Date;
    metodo?: MetodoPagamento;
    chaveIdempotencia?: string;
  },
  agora = new Date(),
) {
  const provedor = provedorAtivo();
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
  const metodo = entrada.metodo ?? "PIX";
  if (!provedor.metodos.includes(metodo))
    throw new AccessError("Forma de pagamento indisponível no provedor atual.", 400);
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
        metodo,
        chaveIdempotencia: entrada.chaveIdempotencia,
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
        metodo,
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
      metodo,
    });
    return await coreDb.cobrancaLicenca.update({
      where: { id: cobranca.id },
      data: {
        providerRef: externa.providerRef,
        checkoutUrl: externa.checkoutUrl,
        pixCopiaECola: externa.pixCopiaECola,
      },
    });
  } catch (error) {
    await coreDb.cobrancaLicenca.update({
      where: { id: cobranca.id },
      data: { status: "CANCELADO", canceladaEm: new Date() },
    });
    throw error;
  }
}

const VALIDADE_CHECKOUT_MS = 24 * 60 * 60 * 1000;

/**
 * Checkout da mensalidade pelo próprio lojista (ADMINISTRADOR). Idempotente pela
 * chave enviada pelo navegador; reaproveita uma cobrança pendente válida do
 * mesmo método e valor. O preço vem do plano da licença, nunca do navegador.
 */
export async function iniciarCheckout(
  ator: Ator,
  empresaId: string,
  entrada: { metodo: MetodoPagamento; chaveIdempotencia: string },
  agora = new Date(),
) {
  const chave = { empresaId, chaveIdempotencia: entrada.chaveIdempotencia };
  const repetida = await coreDb.cobrancaLicenca.findUnique({
    where: { empresaId_chaveIdempotencia: chave },
  });
  if (repetida) return repetida;
  const licenca = await licencaAtual(coreDb, empresaId);
  if (!licenca)
    throw new AccessError(
      "A empresa ainda não tem um plano atribuído. Fale com o suporte.",
      409,
    );
  if (normalizarStatus(licenca.status) === "CANCELADA")
    throw new AccessError(
      "Assinatura cancelada: fale com o suporte para reativar.",
      409,
    );
  const plano = await coreDb.plano.findUnique({ where: { id: licenca.planoId } });
  if (!plano?.ativo || !plano.valorCentavos)
    throw new AccessError(
      "Pagamento online indisponível para o seu plano. Fale com o suporte.",
      409,
    );
  const pendente = await coreDb.cobrancaLicenca.findFirst({
    where: {
      empresaId,
      planoId: plano.id,
      metodo: entrada.metodo,
      status: "PENDENTE",
      providerRef: { not: null },
      vencimento: { gt: agora },
    },
    orderBy: { createdAt: "desc" },
  });
  if (pendente && emCentavos(pendente.valor) === plano.valorCentavos) return pendente;
  try {
    return await criarCobranca(
      ator,
      empresaId,
      {
        planoId: plano.id,
        valorCentavos: plano.valorCentavos,
        metodo: entrada.metodo,
        chaveIdempotencia: entrada.chaveIdempotencia,
        vencimento: new Date(agora.getTime() + VALIDADE_CHECKOUT_MS),
      },
      agora,
    );
  } catch (error) {
    // Duplo clique simultâneo: a segunda requisição perde na unicidade da chave.
    if (typeof error === "object" && error && "code" in error && error.code === "P2002") {
      const existente = await coreDb.cobrancaLicenca.findUnique({
        where: { empresaId_chaveIdempotencia: chave },
      });
      if (existente) return existente;
    }
    throw error;
  }
}

/** Visão do lojista: dados seguros das cobranças da própria empresa. */
export async function cobrancasDaEmpresa(empresaId: string, limite = 12) {
  const cobrancas = await coreDb.cobrancaLicenca.findMany({
    where: { empresaId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limite,
    include: { plano: { select: { nome: true } } },
  });
  return cobrancas.map((c) => ({
    id: c.id,
    plano: c.plano.nome,
    provider: c.provider,
    metodo: c.metodo,
    status: c.status,
    valorCentavos: emCentavos(c.valor),
    vencimento: c.vencimento,
    pagoEm: c.pagoEm,
    canceladaEm: c.canceladaEm,
    estornadaEm: c.estornadaEm,
    diasConcedidos: c.diasConcedidos,
    checkoutUrl: c.status === "PENDENTE" ? c.checkoutUrl : null,
    pixCopiaECola: c.status === "PENDENTE" ? c.pixCopiaECola : null,
    criadaEm: c.createdAt,
  }));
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
      if (
        evento.tipo === "PAGAMENTO_CANCELADO" ||
        evento.tipo === "PAGAMENTO_EXPIRADO"
      ) {
        const cancelado = evento.tipo === "PAGAMENTO_CANCELADO";
        // Transição atômica: só uma cobrança PENDENTE muda; paga fica paga.
        const { count } = await tx.cobrancaLicenca.updateMany({
          where: { id: cobranca.id, status: "PENDENTE" },
          data: cancelado
            ? { status: "CANCELADO", canceladaEm: agora }
            : { status: "EXPIRADO" },
        });
        if (count)
          await registrarAuditoria(tx, SISTEMA, {
            acao: cancelado ? "COBRANCA_CANCELADA" : "COBRANCA_EXPIRADA",
            empresaId: cobranca.empresaId,
            entidade: "CobrancaLicenca",
            entidadeId: cobranca.id,
            detalhes: { provedor, eventId: evento.eventId },
          });
        await concluir();
        return { resultado: "PROCESSADO", cobrancaId: cobranca.id };
      }
      if (evento.tipo === "PAGAMENTO_ESTORNADO") {
        if (cobranca.status !== "PAGO") {
          const erro =
            cobranca.status === "ESTORNADO"
              ? undefined
              : `Estorno para cobrança ${cobranca.status}; conferir manualmente.`;
          await concluir(erro);
          return { resultado: erro ? "IGNORADO" : "PROCESSADO", cobrancaId: cobranca.id, erro };
        }
        const { count } = await tx.cobrancaLicenca.updateMany({
          where: { id: cobranca.id, status: "PAGO" },
          data: { status: "ESTORNADO", estornadaEm: agora },
        });
        if (count === 1) {
          await registrarAuditoria(tx, SISTEMA, {
            acao: "COBRANCA_ESTORNADA",
            empresaId: cobranca.empresaId,
            entidade: "CobrancaLicenca",
            entidadeId: cobranca.id,
            detalhes: {
              provedor,
              eventId: evento.eventId,
              diasRevertidos: cobranca.diasConcedidos ?? 0,
            },
          });
          if (cobranca.diasConcedidos)
            await reverterDiasNaTransacao(tx, SISTEMA, cobranca.empresaId, {
              dias: cobranca.diasConcedidos,
              cobrancaId: cobranca.id,
              origem: `ESTORNO_${provedor}`,
            });
        }
        await concluir();
        return { resultado: "PROCESSADO", cobrancaId: cobranca.id };
      }
      if (cobranca.status === "PAGO" || cobranca.status === "ESTORNADO") {
        await concluir();
        return { resultado: "JA_PAGA", cobrancaId: cobranca.id };
      }
      if (cobranca.status !== "PENDENTE" && cobranca.status !== "EXPIRADO") {
        // Dinheiro recebido para cobrança cancelada: conferência manual.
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
      // Transição atômica PENDENTE/EXPIRADO → PAGO: duas confirmações
      // concorrentes (eventos diferentes) nunca renovam duas vezes.
      const { count } = await tx.cobrancaLicenca.updateMany({
        where: { id: cobranca.id, status: { in: ["PENDENTE", "EXPIRADO"] } },
        data: { status: "PAGO", pagoEm: evento.pagoEm ?? agora },
      });
      if (count !== 1) {
        await concluir();
        return { resultado: "JA_PAGA", cobrancaId: cobranca.id };
      }
      await registrarAuditoria(tx, SISTEMA, {
        acao: "COBRANCA_PAGA",
        empresaId: cobranca.empresaId,
        entidade: "CobrancaLicenca",
        entidadeId: cobranca.id,
        detalhes: { provedor, eventId: evento.eventId, valorCentavos: emCentavos(cobranca.valor) },
      });
      const plano = await tx.plano.findUniqueOrThrow({ where: { id: cobranca.planoId } });
      const licenca = await licencaAtual(tx, cobranca.empresaId);
      let licencaRenovada = false;
      if (!licenca) {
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
      if (licencaRenovada)
        await tx.cobrancaLicenca.update({
          where: { id: cobranca.id },
          data: { diasConcedidos: plano.duracaoDias },
        });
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

/** Eventos que o simulador local pode emitir, como faria o provedor real. */
export const EVENTOS_SIMULAVEIS = {
  aprovar: "PAGAMENTO_CONFIRMADO",
  recusar: "PAGAMENTO_CANCELADO",
  expirar: "PAGAMENTO_EXPIRADO",
  estornar: "PAGAMENTO_ESTORNADO",
} as const;

/**
 * Simulador do provedor (somente com PDV_PAGAMENTO_SIMULADO=true): gera o
 * evento e o processa pelo MESMO caminho do webhook. Com empresaId, restringe à
 * cobrança da própria empresa (simulador do lojista).
 */
export async function simularEvento(
  ator: Ator,
  cobrancaId: string,
  tipo: (typeof EVENTOS_SIMULAVEIS)[keyof typeof EVENTOS_SIMULAVEIS],
  opcoes: { empresaId?: string } = {},
  agora = new Date(),
) {
  if (!simulacaoHabilitada())
    throw new AccessError("Simulação de pagamento desabilitada nesta instalação.", 503);
  const cobranca = await coreDb.cobrancaLicenca.findUnique({ where: { id: cobrancaId } });
  if (!cobranca || (opcoes.empresaId && cobranca.empresaId !== opcoes.empresaId))
    throw new AccessError("Cobrança não encontrada.", 404);
  if (cobranca.provider !== "SIMULADO" || !cobranca.providerRef)
    throw new AccessError("Apenas cobranças simuladas podem ser alteradas aqui.", 409);
  const evento: EventoPagamento = {
    eventId: `sim_evt_${randomUUID()}`,
    tipo,
    providerRef: cobranca.providerRef,
    valorCentavos: tipo === "PAGAMENTO_CONFIRMADO" ? emCentavos(cobranca.valor) : undefined,
    tipoOriginal: tipo,
  };
  const resultado = await processarEventoPagamento(
    "SIMULADO",
    evento,
    JSON.stringify({ ...evento, origem: opcoes.empresaId ? "simulador-lojista" : "painel" }),
    agora,
  );
  await coreDb.$transaction((tx) =>
    registrarAuditoria(tx, ator, {
      acao:
        tipo === "PAGAMENTO_CONFIRMADO"
          ? "COBRANCA_PAGAMENTO_SIMULADO"
          : "COBRANCA_EVENTO_SIMULADO",
      empresaId: cobranca.empresaId,
      entidade: "CobrancaLicenca",
      entidadeId: cobranca.id,
      detalhes: { tipo, resultado: resultado.resultado, eventId: evento.eventId },
    }),
  );
  return resultado;
}

/** Botão do painel: confirma uma cobrança SIMULADA pelo mesmo caminho do webhook. */
export function simularPagamento(ator: Ator, cobrancaId: string, agora = new Date()) {
  return simularEvento(ator, cobrancaId, "PAGAMENTO_CONFIRMADO", {}, agora);
}
