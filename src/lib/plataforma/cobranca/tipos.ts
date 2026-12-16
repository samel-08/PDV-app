/**
 * Contrato de provedor para a MENSALIDADE DO PDV (CobrancaLicenca).
 * Pagamentos das vendas do lojista ficam em PagamentoVenda/src/lib/pagamentos.ts
 * e nunca passam por aqui; nenhum dos dois módulos importa o outro.
 */
export type CodigoProvedor = "SIMULADO" | "ASAAS" | "MERCADO_PAGO";

/** Formas de pagamento da mensalidade; cada provedor declara as que suporta. */
export const METODOS_PAGAMENTO = ["PIX", "CARTAO"] as const;
export type MetodoPagamento = (typeof METODOS_PAGAMENTO)[number];

/** Estados da cobrança da mensalidade (CobrancaLicenca.status). */
export type StatusCobranca =
  | "PENDENTE"
  | "PAGO"
  | "CANCELADO"
  | "EXPIRADO"
  | "ESTORNADO";

/** Evento normalizado: o serviço não conhece o formato de cada provedor. */
export type EventoPagamento = {
  /** Identificador único do evento no provedor: base da idempotência. */
  eventId: string;
  tipo:
    | "PAGAMENTO_CONFIRMADO"
    | "PAGAMENTO_CANCELADO"
    | "PAGAMENTO_EXPIRADO"
    | "PAGAMENTO_ESTORNADO"
    | "OUTRO";
  /** Referência da cobrança no provedor (CobrancaLicenca.providerRef). */
  providerRef: string | null;
  valorCentavos?: number;
  pagoEm?: Date;
  /** Tipo original do provedor, apenas para registro. */
  tipoOriginal: string;
};

export interface ProvedorCobranca {
  readonly codigo: CodigoProvedor;
  /** Formas de pagamento oferecidas por este provedor. */
  readonly metodos: readonly MetodoPagamento[];
  /**
   * Cria a cobrança no provedor e devolve sua referência. Cartão: sempre uma
   * página hospedada pelo provedor (checkoutUrl); o PDV nunca recebe dados de
   * cartão. Pix: código copia e cola. Nada disso libera a licença: só o evento
   * autenticado do provedor (webhook) confirma o pagamento.
   */
  criarCobranca(entrada: {
    cobrancaId: string;
    empresaId: string;
    valorCentavos: number;
    vencimento: Date;
    descricao: string;
    metodo: MetodoPagamento;
  }): Promise<{
    providerRef: string;
    checkoutUrl: string | null;
    pixCopiaECola: string | null;
  }>;
  /**
   * Autentica (assinatura/token do provedor) e interpreta o corpo bruto.
   * Lança erro se a autenticidade não puder ser comprovada.
   */
  interpretarWebhook(corpoBruto: string, headers: Headers): EventoPagamento;
}
