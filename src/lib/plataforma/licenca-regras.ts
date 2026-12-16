/**
 * Regras puras de licença: sem banco nem relógio implícito, para testes com datas fixas.
 * O servidor decide a situação; a interface apenas exibe o resultado.
 */
import { diaNoFuso } from "@/lib/horarios-pico";

export type EstadoLicenca =
  | "SEM_LICENCA"
  | "ATIVA"
  | "A_VENCER"
  | "EM_TOLERANCIA"
  | "VENCIDA"
  | "SUSPENSA"
  | "CANCELADA";
/** Valores gravados em LicencaEmpresa.status. VENCIDA é sempre derivada da data. */
export type StatusLicenca = "ATIVA" | "SUSPENSA" | "CANCELADA";
export type ConfigLicenca = {
  /** Dias antes do vencimento em que o aviso aparece. */
  avisoDias: number;
  /** Dias após o vencimento em que a operação continua liberada. */
  toleranciaDias: number;
  /** Empresa sem licença fica restrita. Desligado preserva instalações atuais. */
  exigirLicenca: boolean;
};
export type LicencaLida = {
  status: string;
  expiraEm: Date;
  motivoBloqueio?: string | null;
  planoNome?: string | null;
};
export type SituacaoLicenca = {
  estado: EstadoLicenca;
  /** Bloqueia escritas operacionais (vendas, cadastros, abertura de caixa). */
  restrita: boolean;
  expiraEm: string | null;
  /** Fim da tolerância: a partir deste instante a operação fica restrita. */
  bloqueioEm: string | null;
  /** Dias inteiros até o vencimento; negativo depois dele. */
  diasRestantes: number | null;
  planoNome: string | null;
  /** Texto para o lojista; vazio quando não há o que avisar. */
  mensagem: string;
};

export const DIA_MS = 86_400_000;
const MODO_RESTRITO =
  "Novas vendas e alterações estão bloqueadas. Você ainda pode consultar o histórico, exportar as vendas e fechar o caixa.";

function inteiro(valor: string | undefined, padrao: number, maximo: number) {
  if (valor === undefined || valor.trim() === "") return padrao;
  const n = Number(valor);
  return Number.isInteger(n) && n >= 0 && n <= maximo ? n : padrao;
}

/** Valores inválidos voltam ao padrão: aviso de 3 dias e nenhuma tolerância. */
export function configLicenca(
  env: Record<string, string | undefined> = process.env,
): ConfigLicenca {
  return {
    avisoDias: inteiro(env.PDV_LICENCA_AVISO_DIAS, 3, 60),
    toleranciaDias: inteiro(env.PDV_LICENCA_TOLERANCIA_DIAS, 0, 60),
    exigirLicenca: ["true", "1", "sim", "yes"].includes(
      env.PDV_LICENCA_OBRIGATORIA?.trim().toLowerCase() ?? "",
    ),
  };
}

/** Status desconhecido é tratado como suspensão (fail-closed). */
export function normalizarStatus(status: string): StatusLicenca {
  if (status === "ATIVA" || status === "VENCIDA") return "ATIVA";
  if (status === "CANCELADA") return "CANCELADA";
  return "SUSPENSA";
}

const formatoData = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});
export function dataBr(data: Date) {
  return formatoData.format(data);
}

/**
 * Último instante do dia civil em São Paulo. O Brasil não adota horário de verão
 * desde 2019; o deslocamento fixo -03:00 precisa ser revisto se isso mudar.
 */
export function fimDoDia(data: Date) {
  return new Date(`${diaNoFuso(data)}T23:59:59.999-03:00`);
}

export function avaliarLicenca(
  licenca: LicencaLida | null,
  agora: Date,
  config: ConfigLicenca,
): SituacaoLicenca {
  if (!licenca)
    return {
      estado: "SEM_LICENCA",
      restrita: config.exigirLicenca,
      expiraEm: null,
      bloqueioEm: null,
      diasRestantes: null,
      planoNome: null,
      mensagem: config.exigirLicenca
        ? `Esta empresa não tem assinatura ativa. ${MODO_RESTRITO}`
        : "",
    };
  const expira = licenca.expiraEm.getTime();
  const bloqueio = expira + config.toleranciaDias * DIA_MS;
  const base = {
    expiraEm: licenca.expiraEm.toISOString(),
    bloqueioEm: new Date(bloqueio).toISOString(),
    diasRestantes: Math.ceil((expira - agora.getTime()) / DIA_MS),
    planoNome: licenca.planoNome ?? null,
  };
  const status = normalizarStatus(licenca.status);
  if (status === "SUSPENSA")
    return {
      ...base,
      estado: "SUSPENSA",
      restrita: true,
      mensagem: `Assinatura suspensa. ${MODO_RESTRITO}`,
    };
  if (status === "CANCELADA")
    return {
      ...base,
      estado: "CANCELADA",
      restrita: true,
      mensagem: `Assinatura cancelada. Os dados da loja foram preservados. ${MODO_RESTRITO}`,
    };
  const agoraMs = agora.getTime();
  if (agoraMs <= expira) {
    const aVencer = expira - agoraMs <= config.avisoDias * DIA_MS;
    const quando =
      diaNoFuso(agora) === diaNoFuso(licenca.expiraEm)
        ? "hoje"
        : `em ${dataBr(licenca.expiraEm)}`;
    return {
      ...base,
      estado: aVencer ? "A_VENCER" : "ATIVA",
      restrita: false,
      mensagem: aVencer
        ? `Sua assinatura vence ${quando}. Renove para evitar a restrição do sistema.`
        : "",
    };
  }
  if (agoraMs <= bloqueio)
    return {
      ...base,
      estado: "EM_TOLERANCIA",
      restrita: false,
      mensagem: `Sua assinatura venceu em ${dataBr(licenca.expiraEm)}. O sistema continua liberado até ${dataBr(new Date(bloqueio))}; depois disso, novas vendas ficam bloqueadas.`,
    };
  return {
    ...base,
    estado: "VENCIDA",
    restrita: true,
    mensagem: `Assinatura vencida em ${dataBr(licenca.expiraEm)}. ${MODO_RESTRITO}`,
  };
}

/**
 * Novo vencimento de uma renovação. Dentro da validade ou da tolerância, soma ao
 * vencimento atual (mantém o aniversário). Depois do bloqueio, conta a partir de hoje.
 */
export function calcularRenovacao(
  expiraAtual: Date | null,
  dias: number,
  agora: Date,
  config: ConfigLicenca,
) {
  if (!Number.isInteger(dias) || dias < 1 || dias > 366)
    throw new RangeError("Informe de 1 a 366 dias.");
  const continua =
    expiraAtual !== null &&
    agora.getTime() <= expiraAtual.getTime() + config.toleranciaDias * DIA_MS;
  const base = continua ? expiraAtual! : agora;
  return {
    base: continua ? ("VENCIMENTO" as const) : ("HOJE" as const),
    expiraEm: fimDoDia(new Date(base.getTime() + dias * DIA_MS)),
  };
}

export type TipoAviso = "LICENCA_ANTECEDENCIA" | "LICENCA_VENCIMENTO" | "LICENCA_ATRASO";
export type AvisoVencimento = { tipo: TipoAviso; chave: string; titulo: string; mensagem: string };

/** Dias civis (São Paulo) de hoje até a data; negativos no passado. */
export function diasCivisAte(data: Date, agora: Date) {
  return Math.round(
    (Date.parse(`${diaNoFuso(data)}T00:00:00Z`) - Date.parse(`${diaNoFuso(agora)}T00:00:00Z`)) / DIA_MS,
  );
}

/** Período de cobrança de uma licença: muda quando o vencimento muda (renovação). */
export function periodoDaLicenca(licenca: { id: string; expiraEm: Date }) {
  return `${licenca.id}:${diaNoFuso(licenca.expiraEm)}`;
}

/**
 * Aviso de pagamento devido agora, se houver: antecedência (a partir de
 * avisoDias dias civis antes do vencimento), dia do vencimento e atraso. A
 * chave é única por tipo e período, então cada aviso nasce no máximo uma vez
 * por renovação. Licenças suspensas ou canceladas não geram aviso de pagamento.
 * Os textos usam datas absolutas: continuam corretos quando lidos dias depois.
 */
export function avisoDeVencimento(
  licenca: { id: string; status: string; expiraEm: Date } | null,
  agora: Date,
  config: ConfigLicenca,
): AvisoVencimento | null {
  if (!licenca || normalizarStatus(licenca.status) !== "ATIVA") return null;
  const periodo = periodoDaLicenca(licenca);
  const vencimento = dataBr(licenca.expiraEm);
  if (agora.getTime() > licenca.expiraEm.getTime()) {
    const bloqueio = new Date(licenca.expiraEm.getTime() + config.toleranciaDias * DIA_MS);
    return {
      tipo: "LICENCA_ATRASO",
      chave: `LICENCA_ATRASO:${periodo}`,
      titulo: `Assinatura vencida em ${vencimento}`,
      mensagem:
        agora.getTime() <= bloqueio.getTime()
          ? `O sistema continua liberado até ${dataBr(bloqueio)}. Pague a mensalidade para evitar o bloqueio de novas vendas.`
          : "Novas vendas e alterações estão bloqueadas até a confirmação do pagamento. Histórico, exportação e fechamento de caixa continuam disponíveis.",
    };
  }
  const dias = diasCivisAte(licenca.expiraEm, agora);
  if (dias <= 0)
    return {
      tipo: "LICENCA_VENCIMENTO",
      chave: `LICENCA_VENCIMENTO:${periodo}`,
      titulo: `Assinatura vence hoje, ${vencimento}`,
      mensagem: "Pague agora para continuar vendendo sem interrupção.",
    };
  if (dias <= config.avisoDias)
    return {
      tipo: "LICENCA_ANTECEDENCIA",
      chave: `LICENCA_ANTECEDENCIA:${periodo}`,
      titulo: `Assinatura vence em ${vencimento}`,
      mensagem: "Pague a mensalidade com antecedência para evitar a restrição do sistema.",
    };
  return null;
}
