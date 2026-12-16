/**
 * Regras de cobrança definidas pelo Super Admin: antecedência do aviso de
 * vencimento e tolerância depois dele (ConfiguracaoPlataforma "global").
 * Sem registro no banco valem as variáveis PDV_LICENCA_AVISO_DIAS e
 * PDV_LICENCA_TOLERANCIA_DIAS. "Licença obrigatória" continua só no ambiente:
 * muda o comportamento de toda a instalação e é decisão de implantação.
 *
 * A leitura usada a cada requisição das lojas tem cache de 30 segundos por
 * processo; quem salva limpa o cache do próprio processo, e as demais
 * instâncias passam a usar o valor novo em até 30 segundos.
 */
import type { Prisma } from "@prisma/client";
import { coreDb } from "@/lib/db-core";
import { registrarAuditoria, type Ator } from "@/lib/plataforma/auditoria";
import { configLicenca, type ConfigLicenca } from "@/lib/plataforma/licenca-regras";
import { AccessError } from "@/lib/tenant-context";

const ID = "global";
export const MAXIMO_DIAS = 60;
const CACHE_MS = 30_000;
let cache: { valor: ConfigLicenca; ate: number } | null = null;

type Leitor = Pick<Prisma.TransactionClient, "configuracaoPlataforma">;

/** Leitura sem cache (por exemplo, dentro da transação de uma renovação). */
export async function lerConfigLicenca(db: Leitor = coreDb): Promise<ConfigLicenca> {
  const ambiente = configLicenca();
  const linha = await db.configuracaoPlataforma.findUnique({ where: { id: ID } });
  return linha
    ? { ...ambiente, avisoDias: linha.avisoDias, toleranciaDias: linha.toleranciaDias }
    : ambiente;
}

export async function configLicencaAtual(): Promise<ConfigLicenca> {
  const agora = Date.now();
  if (cache && cache.ate > agora) return cache.valor;
  const valor = await lerConfigLicenca();
  cache = { valor, ate: agora + CACHE_MS };
  return valor;
}

export function limparCacheConfiguracao() {
  cache = null;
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
  limparCacheConfiguracao();
  return configuracaoPlataforma();
}
