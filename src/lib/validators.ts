import { z } from "zod";
import { centavosDeNumero, MAXIMO_ENTRADA_CENTAVOS, normalizarQuantidade } from "@/lib/dinheiro";
import { MAXIMO_ESTOQUE, MAXIMO_QUANTIDADE_VENDA } from "@/lib/numero";

export const UNIDADES = ["KG", "UN", "CX", "G"] as const;
export type UnidadeMedida = (typeof UNIDADES)[number];

/** Primeira mensagem de validação, em vez da lista de erros em JSON. */
export function mensagemDeErro(e: unknown, padrao: string) {
  if (e instanceof z.ZodError) return e.issues[0]?.message ?? padrao;
  return e instanceof Error ? e.message : padrao;
}

/**
 * Valor em reais vindo da API (número, ou texto com ponto decimal), entregue em
 * CENTAVOS inteiros. No máximo duas casas e R$ 9.999.999,99.
 */
const dinheiro = (mensagem = "Informe o valor com no máximo duas casas decimais.") =>
  z
    .union([z.number(), z.string().trim().regex(/^\d+(\.\d+)?$/, "Informe um valor válido.").transform(Number)])
    .pipe(z.number().finite().nonnegative().max(MAXIMO_ENTRADA_CENTAVOS / 100))
    .transform((valor, ctx) => {
      const centavos = centavosDeNumero(valor);
      if (Number.isNaN(centavos)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: mensagem });
        return z.NEVER;
      }
      return centavos;
    });

/** Quantidade ou saldo com até três casas (gramas); sobras são arredondadas. */
const quantidadeEstoque = () =>
  z.coerce.number().finite().min(-MAXIMO_ESTOQUE).max(MAXIMO_ESTOQUE).transform(normalizarQuantidade);

export const FORMAS_PAGAMENTO = ["DINHEIRO", "PIX", "CREDITO", "DEBITO", "OUTROS"] as const;
export type FormaPagamento = (typeof FORMAS_PAGAMENTO)[number];

const categoriaIdField = z
  .union([z.string(), z.null(), z.literal("")])
  .optional()
  .transform((v) => {
    if (v === "" || v === null || v === undefined) return null;
    return v;
  });

/** precoCusto e precoVenda saem em centavos. */
export const produtoCreateSchema = z.object({
  nome: z.string().min(1, "Informe o nome."),
  codigo: z.string().min(1, "Informe o código.").max(64),
  precoCusto: dinheiro(),
  precoVenda: dinheiro(),
  markupPercent: z.coerce.number().optional(),
  unidadeMedida: z.enum(UNIDADES).default("UN"),
  estoqueAtual: quantidadeEstoque().optional().default(0),
  estoqueMinimo: quantidadeEstoque().optional().default(0),
  categoriaId: categoriaIdField,
  ativo: z.coerce.boolean().optional().default(true),
});

/** Saldo que estava na tela quando a pessoa digitou o novo; ver `conferirSaldoLido`. */
const estoqueAnterior = quantidadeEstoque().optional();

export const produtoUpdateSchema = produtoCreateSchema.partial().extend({ estoqueAnterior });

export const categoriaCreateSchema = z.object({
  nome: z.string().min(1, "Informe o nome da categoria.").max(80),
});

export const pagamentoSchema = z
  .object({
    formaPagamento: z.enum(FORMAS_PAGAMENTO),
    valor: dinheiro("Informe o pagamento com no máximo duas casas decimais.").refine(
      (centavos) => centavos > 0,
      "Valor do pagamento deve ser positivo.",
    ),
  })
  .transform(({ formaPagamento, valor }) => ({ formaPagamento, valorCentavos: valor }));

export const vendaCreateSchema = z.object({
  itens: z
    .array(
      z.object({
        produtoId: z.string().min(1),
        quantidade: z.coerce
          .number()
          .refine((n) => Number.isFinite(n) && n >= 0.0005 && n <= MAXIMO_QUANTIDADE_VENDA, "Quantidade inválida."),
      })
    )
    .min(1),
  pagamentos: z.array(pagamentoSchema).min(1, "Informe pelo menos uma forma de pagamento."),
});

/** Os valores do caixa saem em centavos. */
export const caixaAbrirSchema = z.object({
  valorInicial: dinheiro(),
});

export const caixaValorSchema = z.object({
  valor: dinheiro().refine((v) => v > 0, "O valor deve ser positivo."),
  descricao: z.string().max(200).optional(),
});

export const caixaFecharSchema = z.object({
  saldoInformado: dinheiro().optional(),
});

export const ajusteEstoqueSchema = z.object({
  produtoId: z.string().min(1),
  tipo: z.enum(["ENTRADA", "SAIDA", "AJUSTE"]),
  quantidade: quantidadeEstoque().refine((n) => n > 0, "Quantidade deve ser positiva."),
  motivo: z.string().min(1, "Motivo é obrigatório.").max(200),
  estoqueAnterior,
});

export const configBalancaSchema = z
  .object({
    tamanhoCodigoBarras: z.coerce.number().int().min(4).max(64),
    prefixoIdentificacao: z.string().max(32).optional().default(""),
    codigoProdutoInicio: z.coerce.number().int().min(1),
    codigoProdutoFim: z.coerce.number().int().min(1),
    pesoValorInicio: z.coerce.number().int().min(1),
    pesoValorFim: z.coerce.number().int().min(1),
    contemTipo: z.enum(["PESO", "VALOR"]),
    casasDecimais: z.coerce.number().int().min(0).max(3),
  })
  .superRefine((d, ctx) => {
    if (d.codigoProdutoFim < d.codigoProdutoInicio) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Posição final do código do produto deve ser ≥ à inicial.",
        path: ["codigoProdutoFim"],
      });
    }
    if (d.pesoValorFim < d.pesoValorInicio) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Posição final do peso/valor deve ser ≥ à inicial.",
        path: ["pesoValorFim"],
      });
    }
    const rangesOverlap = !(
      d.codigoProdutoFim < d.pesoValorInicio || d.pesoValorFim < d.codigoProdutoInicio
    );
    if (rangesOverlap) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "As faixas do código do produto e do peso/valor não podem se sobrepor.",
        path: ["pesoValorInicio"],
      });
    }
    if (d.contemTipo === "VALOR" && d.casasDecimais > 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Para valor, no máximo 2 casas decimais.",
        path: ["casasDecimais"],
      });
    }
    if (d.contemTipo === "PESO" && d.casasDecimais > 3) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Para peso, no máximo 3 casas decimais.",
        path: ["casasDecimais"],
      });
    }
    if (d.tamanhoCodigoBarras < Math.max(d.codigoProdutoFim, d.pesoValorFim)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "O tamanho total do código deve cobrir todas as posições configuradas.",
        path: ["tamanhoCodigoBarras"],
      });
    }
  });
