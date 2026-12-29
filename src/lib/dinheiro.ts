/**
 * Dinheiro em centavos inteiros: única fonte de conversão, cálculo e
 * arredondamento dos valores operacionais. Regra: meio centavo para cima.
 *
 * Dentro do sistema todo valor é um inteiro em centavos e o nome termina em
 * "Centavos". Reais (número com duas casas) existem só na borda: corpo e
 * resposta das APIs, tela e colunas legadas mantidas até a v7.
 */

import {
  conformeArquivo,
  digitosDoNumero,
  escalar,
  lerNumero,
  MAXIMO_ESTOQUE,
  mensagemAmbigua,
  separadorDecimal,
  type Lido,
  type Separador,
} from "@/lib/numero";

/** Maior valor aceito numa entrada: R$ 9.999.999,99. */
export const MAXIMO_ENTRADA_CENTAVOS = 999_999_999;
/** Limite das colunas INTEGER: R$ 21.474.836,47. */
export const LIMITE_CENTAVOS = 2_147_483_647;

/** Número em reais → centavos. NaN se tiver fração de centavo. */
export function centavosDeNumero(valor: number): number {
  const centavos = Math.round(valor * 100);
  // Tolera só o ruído binário (0.1 + 0.2), nunca uma terceira casa real.
  return Math.abs(valor * 100 - centavos) < 1e-6 ? centavos + 0 : Number.NaN;
}

/**
 * Texto digitado → centavos, lendo os dígitos, sem ponto flutuante. Aceita
 * "89,90", "89.9", "1.234,56", "1,234.56" e "1.234" (milhar: preço digitado não
 * tem três casas). NaN para texto inválido ou ambíguo ("1,005", "0.500").
 */
export function reaisParaCentavos(texto: string): number {
  const leitura = lerNumero(texto.trim().replace(/^R\$\s*/, ""), (s) => (s === "." ? "milhar" : null));
  if (leitura.tipo !== "numero" || leitura.negativo || leitura.fracao.length > 2) return Number.NaN;
  const centavos = escalar(leitura.inteiro, leitura.fracao, 2);
  return centavos <= MAXIMO_ENTRADA_CENTAVOS ? centavos : Number.NaN;
}

/** Célula de planilha: o texto e, quando a célula é numérica, o valor guardado. */
export type Celula = { texto: string; numero?: number };

const semMoeda = (texto: string) => texto.trim().replace(/^R\$\s*/i, "");

/** Separador decimal demonstrado pelas células de texto; as numéricas não dependem dele. */
export function separadorDasCelulas(celulas: Celula[]): Separador | null {
  return separadorDecimal(celulas.filter((c) => c.numero === undefined).map((c) => semMoeda(c.texto)));
}

function lerCelula(celula: Celula, decimal: Separador | null, casas: number, maximo: number): Lido {
  const nativo = celula.numero === undefined ? null : digitosDoNumero(celula.numero);
  if (celula.numero !== undefined && nativo === null) return { valor: null, erro: "número fora do limite" };
  const texto = nativo ?? semMoeda(celula.texto);
  // O valor nativo já vem com ponto decimal, qualquer que seja o resto do arquivo.
  const leitura = lerNumero(texto, conformeArquivo(nativo === null ? decimal : "."));
  if (leitura.tipo === "invalido") return { valor: null, erro: `"${celula.texto}" não é um número` };
  if (leitura.tipo === "ambiguo") return { valor: null, erro: mensagemAmbigua(texto, leitura, true) };
  if (leitura.negativo && /[1-9]/.test(leitura.inteiro + leitura.fracao))
    return { valor: null, erro: `"${celula.texto}" é negativo` };
  const valor = escalar(leitura.inteiro, leitura.fracao, casas);
  if (valor > maximo) return { valor: null, erro: `"${celula.texto}" está acima do limite permitido` };
  return { valor, erro: null };
}

/**
 * Preço de planilha → centavos. Aceita mais de duas casas (resultado de fórmula)
 * e arredonda meio centavo para cima pelos dígitos.
 */
export function lerPrecoDaCelula(celula: Celula, decimal: Separador | null): Lido {
  return lerCelula(celula, decimal, 2, MAXIMO_ENTRADA_CENTAVOS);
}

/** Estoque de planilha → quantidade com três casas. */
export function lerEstoqueDaCelula(celula: Celula, decimal: Separador | null): Lido {
  const lido = lerCelula(celula, decimal, 3, MAXIMO_ESTOQUE * 1000);
  return lido.valor === null ? lido : { valor: lido.valor / 1000, erro: null };
}

/** Quantidade digitada: "1,5", "1.5" e "1.500" (milhar). NaN para texto inválido. */
export function quantidadeDoTexto(texto: string): number {
  const limpo = texto.trim();
  if (!/^-?[\d.,]*\d[.,]?$/.test(limpo)) return Number.NaN;
  const milhar = limpo.includes(",") || /^-?\d{1,3}(\.\d{3})+$/.test(limpo);
  return Number((milhar ? limpo.replace(/\./g, "") : limpo).replace(",", "."));
}

/** Centavos → reais, só para exibir ou responder. */
export function reais(centavos: number): number {
  return centavos / 100;
}

/** "1234,56": valor para um campo de texto editável. */
export function centavosParaCampo(centavos: number): string {
  return (centavos / 100).toFixed(2).replace(".", ",");
}

/** Quantidade em milésimos inteiros (gramas, quando a unidade é kg). */
export function milesimos(quantidade: number): number {
  return Math.round(quantidade * 1000);
}

/** Quantidade normalizada a três casas, sem o resíduo binário de somas. */
export function normalizarQuantidade(quantidade: number): number {
  return milesimos(quantidade) / 1000;
}

/**
 * Preço por unidade × quantidade (até três casas), meio centavo para cima. O
 * produto é feito com inteiros exatos; `BigInt` cobre os extremos de cadastro.
 */
export function subtotalCentavos(precoCentavos: number, quantidade: number): number {
  const produto = BigInt(precoCentavos) * BigInt(milesimos(quantidade));
  return Number((produto + BigInt(500)) / BigInt(1000));
}

/** Média em centavos, meio centavo para cima (ticket médio). */
export function mediaCentavos(totalCentavos: number, quantidade: number): number {
  return quantidade > 0 ? Math.floor((2 * totalCentavos + quantidade) / (2 * quantidade)) : 0;
}

/** Preço de venda a partir do custo e do markup (%), meio centavo para cima. */
export function precoPorMarkup(custoCentavos: number, markupPercent: number): number {
  return Math.floor((custoCentavos * (10_000 + Math.round(markupPercent * 100)) + 5_000) / 10_000);
}

type Gravacao<T> = { [K in keyof T & string]: T[K] } & {
  [K in keyof T & string as `${K}Centavos`]: T[K];
};

/**
 * Dados de gravação de valores em centavos: preenche a coluna `*Centavos` e a
 * coluna legada em reais. Durante a v6 os dois formatos são gravados juntos,
 * para que a versão anterior possa voltar a operar sobre o mesmo banco.
 */
export function gravarCentavos<T extends Record<string, number | null>>(centavos: T): Gravacao<T> {
  const dados: Record<string, number | null> = {};
  for (const [campo, valor] of Object.entries(centavos)) {
    if (valor !== null && (!Number.isSafeInteger(valor) || Math.abs(valor) > LIMITE_CENTAVOS))
      throw new RangeError(`Valor em centavos inválido em ${campo}.`);
    dados[`${campo}Centavos`] = valor;
    dados[campo] = valor === null ? null : reais(valor);
  }
  return dados as Gravacao<T>;
}

/**
 * Registro do banco → resposta da API: cada `campoCentavos` vira `campo` em
 * reais, inclusive dentro de relações. O contrato das APIs não muda na v6.
 */
export function emReais(registro: object): Record<string, unknown> {
  const saida: Record<string, unknown> = {};
  for (const [campo, valor] of Object.entries(registro)) {
    if (campo.endsWith("Centavos"))
      saida[campo.slice(0, -"Centavos".length)] = typeof valor === "number" ? reais(valor) : valor;
    else if (!(`${campo}Centavos` in registro)) saida[campo] = converterRelacao(valor);
  }
  return saida;
}

function converterRelacao(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(converterRelacao);
  if (valor && typeof valor === "object" && !(valor instanceof Date)) return emReais(valor);
  return valor;
}

/** Campo de valor → reais para o corpo da API. Vazio vale zero; inválido lança erro. */
export function valorDoCampo(texto: string): number {
  if (!texto.trim()) return 0;
  const centavos = reaisParaCentavos(texto);
  if (Number.isNaN(centavos)) throw new Error("Informe um valor válido, como 12,50.");
  return reais(centavos);
}
