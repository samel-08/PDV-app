/**
 * Serviço privilegiado de licenças. Usa o cliente global: só pode ser chamado pelo
 * tenantRoute (leitura da própria empresa), pelo painel da plataforma e por webhooks.
 */
import type { Prisma } from "@prisma/client";
import { coreDb } from "@/lib/db-core";
import { AccessError } from "@/lib/tenant-context";
import { registrarAuditoria, type Ator } from "@/lib/plataforma/auditoria";
import { configLicencaAtual, lerConfigLicenca } from "@/lib/plataforma/configuracao";
import {
  avaliarLicenca,
  calcularRenovacao,
  fimDoDia,
  normalizarStatus,
  DIA_MS,
  type SituacaoLicenca,
} from "@/lib/plataforma/licenca-regras";

type Db = Prisma.TransactionClient | typeof coreDb;

/** Licença vigente: a mais recente da empresa. */
export function licencaAtual(db: Db, empresaId: string) {
  return db.licencaEmpresa.findFirst({
    where: { empresaId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    include: { plano: { select: { id: true, nome: true, duracaoDias: true } } },
  });
}

export async function situacaoLicencaEmpresa(
  empresaId: string,
  agora = new Date(),
): Promise<SituacaoLicenca> {
  const [licenca, config] = await Promise.all([
    licencaAtual(coreDb, empresaId),
    configLicencaAtual(),
  ]);
  return avaliarLicenca(
    licenca && { ...licenca, planoNome: licenca.plano.nome },
    agora,
    config,
  );
}

export type AcaoLicenca =
  | { acao: "atribuir"; planoId: string; diasIniciais?: number }
  | { acao: "renovar"; dias?: number }
  | { acao: "suspender"; motivo: string }
  | { acao: "reativar"; motivo?: string }
  | { acao: "cancelar"; motivo: string };

function conflitoLicenca() {
  return new AccessError(
    "A licença foi alterada por outra operação ao mesmo tempo. Tente novamente.",
    409,
    "CONFLITO_CONCORRENTE",
  );
}

/**
 * Estorno de pagamento: devolve os dias concedidos por aquela cobrança. Usa o
 * mesmo compare-and-swap da renovação. Retorna o novo vencimento (ou null).
 */
export async function reverterDiasNaTransacao(
  tx: Prisma.TransactionClient,
  ator: Ator,
  empresaId: string,
  entrada: { dias: number; cobrancaId: string; origem: string },
) {
  const atual = await licencaAtual(tx, empresaId);
  if (!atual || entrada.dias < 1) return null;
  const expiraNova = new Date(atual.expiraEm.getTime() - entrada.dias * DIA_MS);
  const { count } = await tx.licencaEmpresa.updateMany({
    where: { id: atual.id, expiraEm: atual.expiraEm },
    data: { expiraEm: expiraNova },
  });
  if (count !== 1) throw conflitoLicenca();
  await registrarAuditoria(tx, ator, {
    acao: "LICENCA_DIAS_ESTORNADOS",
    empresaId,
    entidade: "LicencaEmpresa",
    entidadeId: atual.id,
    detalhes: {
      origem: entrada.origem,
      cobrancaId: entrada.cobrancaId,
      dias: entrada.dias,
      expiraAnterior: atual.expiraEm,
      expiraNova,
    },
  });
  return expiraNova;
}

/** Renovação dentro de uma transação já aberta (painel ou pagamento confirmado). */
export async function renovarNaTransacao(
  tx: Prisma.TransactionClient,
  ator: Ator,
  empresaId: string,
  entrada: { dias?: number; planoId?: string; origem: string; cobrancaId?: string },
  agora: Date,
) {
  const atual = await licencaAtual(tx, empresaId);
  if (!atual)
    throw new AccessError(
      "A empresa ainda não tem licença. Atribua um plano primeiro.",
      409,
    );
  const status = normalizarStatus(atual.status);
  if (status === "CANCELADA")
    throw new AccessError("Licença cancelada: reative antes de renovar.", 409);
  const plano = entrada.planoId
    ? await tx.plano.findUnique({ where: { id: entrada.planoId } })
    : atual.plano;
  if (!plano) throw new AccessError("Plano não encontrado.", 404);
  const dias = entrada.dias ?? plano.duracaoDias;
  // Lida na própria transação: a tolerância vigente decide a base da renovação.
  const renovacao = calcularRenovacao(atual.expiraEm, dias, agora, await lerConfigLicenca(tx));
  // Compare-and-swap: duas renovações concorrentes (PostgreSQL READ COMMITTED)
  // não podem partir do mesmo vencimento; a perdedora é desfeita e repetida.
  const { count } = await tx.licencaEmpresa.updateMany({
    where: { id: atual.id, expiraEm: atual.expiraEm },
    data: { expiraEm: renovacao.expiraEm, planoId: plano.id },
  });
  if (count !== 1) throw conflitoLicenca();
  const licenca = await tx.licencaEmpresa.findUniqueOrThrow({
    where: { id: atual.id },
  });
  await registrarAuditoria(tx, ator, {
    acao: "LICENCA_RENOVADA",
    empresaId,
    entidade: "LicencaEmpresa",
    entidadeId: atual.id,
    detalhes: {
      origem: entrada.origem,
      cobrancaId: entrada.cobrancaId,
      dias,
      base: renovacao.base,
      expiraAnterior: atual.expiraEm,
      expiraNova: renovacao.expiraEm,
      plano: plano.nome,
      statusMantido: status,
    },
  });
  return licenca;
}

/** Ações administrativas: uma transação, sempre auditada. Não apaga dados. */
export async function executarAcaoLicenca(
  ator: Ator,
  empresaId: string,
  entrada: AcaoLicenca,
  agora = new Date(),
) {
  return coreDb.$transaction(async (tx) => {
    const empresa = await tx.empresa.findUnique({ where: { id: empresaId } });
    if (!empresa) throw new AccessError("Empresa não encontrada.", 404);
    if (entrada.acao === "renovar")
      return renovarNaTransacao(
        tx,
        ator,
        empresaId,
        { dias: entrada.dias, origem: "MANUAL" },
        agora,
      );
    const atual = await licencaAtual(tx, empresaId);
    if (entrada.acao === "atribuir") {
      const plano = await tx.plano.findUnique({ where: { id: entrada.planoId } });
      if (!plano || !plano.ativo)
        throw new AccessError("Plano não encontrado ou inativo.", 404);
      if (atual) {
        const licenca = await tx.licencaEmpresa.update({
          where: { id: atual.id },
          data: { planoId: plano.id },
        });
        await registrarAuditoria(tx, ator, {
          acao: "LICENCA_PLANO_ALTERADO",
          empresaId,
          entidade: "LicencaEmpresa",
          entidadeId: atual.id,
          detalhes: { de: atual.plano.nome, para: plano.nome },
        });
        return licenca;
      }
      const dias = entrada.diasIniciais ?? plano.duracaoDias;
      if (!Number.isInteger(dias) || dias < 1 || dias > 366)
        throw new AccessError("Informe de 1 a 366 dias.", 400);
      const licenca = await tx.licencaEmpresa.create({
        data: {
          empresaId,
          planoId: plano.id,
          status: "ATIVA",
          inicioEm: agora,
          expiraEm: fimDoDia(new Date(agora.getTime() + dias * DIA_MS)),
        },
      });
      await registrarAuditoria(tx, ator, {
        acao: "LICENCA_CRIADA",
        empresaId,
        entidade: "LicencaEmpresa",
        entidadeId: licenca.id,
        detalhes: { plano: plano.nome, dias, expiraEm: licenca.expiraEm },
      });
      return licenca;
    }
    if (!atual)
      throw new AccessError(
        "A empresa ainda não tem licença. Atribua um plano primeiro.",
        409,
      );
    const anterior = normalizarStatus(atual.status);
    const novo =
      entrada.acao === "suspender"
        ? "SUSPENSA"
        : entrada.acao === "cancelar"
          ? "CANCELADA"
          : "ATIVA";
    if (anterior === novo)
      throw new AccessError("A licença já está nessa situação.", 409);
    const motivo = entrada.motivo?.trim() || null;
    const licenca = await tx.licencaEmpresa.update({
      where: { id: atual.id },
      data: { status: novo, motivoBloqueio: novo === "ATIVA" ? null : motivo },
    });
    await registrarAuditoria(tx, ator, {
      acao:
        entrada.acao === "suspender"
          ? "LICENCA_SUSPENSA"
          : entrada.acao === "cancelar"
            ? "LICENCA_CANCELADA"
            : "LICENCA_REATIVADA",
      empresaId,
      entidade: "LicencaEmpresa",
      entidadeId: atual.id,
      detalhes: { de: anterior, para: novo, motivo, expiraEm: atual.expiraEm },
    });
    return licenca;
  });
}
