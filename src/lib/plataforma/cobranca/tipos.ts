/**
 * Contrato de provedor para a MENSALIDADE DO PDV (CobrancaLicenca).
 * Pagamentos das vendas do lojista ficam em PagamentoVenda/src/lib/pagamentos.ts
 * e nunca passam por aqui; nenhum dos dois módulos importa o outro.
 */
export type CodigoProvedor = "SIMULADO" | "ASAAS" | "MERCADO_PAGO";

/** Evento normalizado: o serviço não conhece o formato de cada provedor. */
export type EventoPagamento = {
  /** Identificador único do evento no provedor: base da idempotência. */
  eventId: string;
  tipo: "PAGAMENTO_CONFIRMADO" | "PAGAMENTO_CANCELADO" | "OUTRO";
  /** Referência da cobrança no provedor (CobrancaLicenca.providerRef). */
  providerRef: string | null;
  valorCentavos?: number;
  pagoEm?: Date;
  /** Tipo original do provedor, apenas para registro. */
  tipoOriginal: string;
};

export interface ProvedorCobranca {
  readonly codigo: CodigoProvedor;
  /** Cria a cobrança no provedor e devolve sua referência. */
  criarCobranca(entrada: {
    cobrancaId: string;
    empresaId: string;
    valorCentavos: number;
    vencimento: Date;
    descricao: string;
  }): Promise<{ providerRef: string; urlPagamento: string | null }>;
  /**
   * Autentica (assinatura/token do provedor) e interpreta o corpo bruto.
   * Lança erro se a autenticidade não puder ser comprovada.
   */
  interpretarWebhook(corpoBruto: string, headers: Headers): EventoPagamento;
}
