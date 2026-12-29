/**
 * Regras de cobrança definidas pelo Super Admin: antecedência do aviso de
 * vencimento e tolerância depois dele (ConfiguracaoPlataforma "global").
 * Sem registro no banco valem as variáveis PDV_LICENCA_AVISO_DIAS e
 * PDV_LICENCA_TOLERANCIA_DIAS. "Licença obrigatória" continua só no ambiente:
 * muda o comportamento de toda a instalação e é decisão de implantação.
 *
 * Sempre lidas do banco (uma linha, pela chave primária): todas as instâncias
 * aplicam a mesma regra no instante em que ela é salva. Se não houver registro
 * no banco, cada processo usa o próprio ambiente, que precisa ser igual em todos.
 */
import type { Prisma } from "@prisma/client";
import { coreDb } from "@/lib/db-core";
import { registrarAuditoria, type Ator } from "@/lib/plataforma/auditoria";
import { configLicenca, type ConfigLicenca } from "@/lib/plataforma/licenca-regras";
import { AccessError } from "@/lib/tenant-context";

const ID = "global";
export const MAXIMO_DIAS = 60;

type Leitor = Pick<Prisma.TransactionClient, "configuracaoPlataforma">;

/** Regras em vigor; dentro de uma transação, passe o cliente dela. */
export async function lerConfigLicenca(db: Leitor = coreDb): Promise<ConfigLicenca> {
  const ambiente = configLicenca();
  const linha = await db.configuracaoPlataforma.findUnique({ where: { id: ID } });
  return linha
    ? { ...ambiente, avisoDias: linha.avisoDias, toleranciaDias: linha.toleranciaDias }
    : ambiente;
}

export async function configuracaoPlataforma() {
  const ambiente = configLicenca();
  const linha = await coreDb.configuracaoPlataforma.findUnique({ where: { id: ID } });
  return {
    avisoDias: linha?.avisoDias ?? ambiente.avisoDias,
    toleranciaDias: linha?.toleranciaDias ?? ambiente.toleranciaDias,
    exigirLicenca: ambiente.exigirLicenca,
    origem: linha ? ("painel" as const) : ("ambiente" as const),
    atualizadoEm: linha?.atualizadoEm ?? null,
    ambiente: { avisoDias: ambiente.avisoDias, toleranciaDias: ambiente.toleranciaDias },
    maximoDias: MAXIMO_DIAS,
  };
}

function dias(valor: number, nome: string) {
  if (!Number.isInteger(valor) || valor < 0 || valor > MAXIMO_DIAS)
    throw new AccessError(`${nome}: informe um número inteiro de 0 a ${MAXIMO_DIAS} dias.`, 400);
  return valor;
}

export async function salvarConfiguracao(
  ator: Ator,
  entrada: { avisoDias: number; toleranciaDias: number },
) {
  const dados = {
    avisoDias: dias(entrada.avisoDias, "Antecedência do aviso"),
    toleranciaDias: dias(entrada.toleranciaDias, "Tolerância"),
  };
  await coreDb.$transaction(async (tx) => {
    const antes = await tx.configuracaoPlataforma.findUnique({ where: { id: ID } });
    await tx.configuracaoPlataforma.upsert({
      where: { id: ID },
      create: { id: ID, ...dados, atualizadoPor: ator.usuarioId },
      update: { ...dados, atualizadoPor: ator.usuarioId },
    });
    await registrarAuditoria(tx, ator, {
      acao: "PLATAFORMA_CONFIGURACAO_ALTERADA",
      entidade: "ConfiguracaoPlataforma",
      entidadeId: ID,
      detalhes: {
        antes: antes ? { avisoDias: antes.avisoDias, toleranciaDias: antes.toleranciaDias } : "ambiente",
        depois: dados,
      },
    });
  });
  return configuracaoPlataforma();
}
