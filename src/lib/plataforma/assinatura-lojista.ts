/**
 * Fachada ESTREITA da camada da plataforma para as rotas /api/assinatura do
 * lojista. Toda função recebe o empresaId do contexto autenticado (tenantRoute)
 * e só lê ou altera cobranças dessa empresa. É o único módulo da plataforma que
 * rotas de empresa podem importar (contrato em tests/operational/scope.test.ts).
 */
import { coreDb } from "@/lib/db-core";
import type { SituacaoLicenca } from "@/lib/plataforma/licenca-regras";
import { licencaAtual } from "@/lib/plataforma/licencas";
import {
  cobrancasDaEmpresa,
  EVENTOS_SIMULAVEIS,
  iniciarCheckout,
  provedorAtivo,
  simularEvento,
} from "@/lib/plataforma/cobranca/servico";
import { simulacaoHabilitada } from "@/lib/plataforma/cobranca/simulado";
import { METODOS_PAGAMENTO, type MetodoPagamento } from "@/lib/plataforma/cobranca/tipos";

export { METODOS_PAGAMENTO };

export async function resumoAssinatura(
  empresaId: string,
  situacao: SituacaoLicenca | null,
) {
  const licenca = await licencaAtual(coreDb, empresaId);
  const plano = licenca
    ? await coreDb.plano.findUnique({
        where: { id: licenca.planoId },
        select: { nome: true, duracaoDias: true, valorCentavos: true, ativo: true },
      })
    : null;
  const provedor = provedorAtivo();
  return {
    situacao,
    plano,
    checkoutDisponivel: Boolean(
      provedor && plano?.ativo && plano.valorCentavos && licenca?.status !== "CANCELADA",
    ),
    provedor: provedor ? { codigo: provedor.codigo, metodos: provedor.metodos } : null,
    simulador: simulacaoHabilitada(),
    cobrancas: await cobrancasDaEmpresa(empresaId),
  };
}

export async function checkoutLojista(
  usuarioId: string,
  empresaId: string,
  entrada: { metodo: MetodoPagamento; chaveIdempotencia: string },
) {
  const cobranca = await iniciarCheckout(
    { usuarioId, papel: "ADMINISTRADOR" },
    empresaId,
    entrada,
  );
  const pendente = cobranca.status === "PENDENTE";
  return {
    id: cobranca.id,
    status: cobranca.status,
    metodo: cobranca.metodo,
    checkoutUrl: pendente ? cobranca.checkoutUrl : null,
    pixCopiaECola: pendente ? cobranca.pixCopiaECola : null,
    vencimento: cobranca.vencimento,
  };
}

export async function simularLojista(
  usuarioId: string,
  empresaId: string,
  entrada: { cobrancaId: string; acao: keyof typeof EVENTOS_SIMULAVEIS },
) {
  const resultado = await simularEvento(
    { usuarioId, papel: "ADMINISTRADOR" },
    entrada.cobrancaId,
    EVENTOS_SIMULAVEIS[entrada.acao],
    { empresaId },
  );
  return { resultado: resultado.resultado };
}
