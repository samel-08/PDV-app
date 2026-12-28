/**
 * Dinheiro em centavos inteiros: única fonte de conversão, cálculo e
 * arredondamento dos valores operacionais. Regra: meio centavo para cima.
 *
 * Dentro do sistema todo valor é um inteiro em centavos e o nome termina em
 * "Centavos". Reais (número com duas casas) existem só na borda: corpo e
 * resposta das APIs, tela e colunas legadas mantidas até a v7.
 */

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
 * "89,90", "89.9", "1.234,56", "1,234.56" e "1.234" (milhar). NaN para texto
 * inválido ou ambíguo ("1,005" não é adivinhado).
 */
export function reaisParaCentavos(texto: string): number {
  const limpo = texto.trim().replace(/^R\$\s*/, "");
  const normal = /,\d{1,2}$/.test(limpo)
    ? limpo.replace(/\./g, "").replace(",", ".")
    : /^\d{1,3}(\.\d{3})+$/.test(limpo)
      ? limpo.replace(/\./g, "")
      : /^\d{1,3}(,\d{3})+\.\d{1,2}$/.test(limpo)
        ? limpo.replace(/,/g, "")
        : limpo;
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(normal);
  if (!m) return Number.NaN;
  return Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0"));
}

/**
 * Preço de planilha → centavos. Aceita mais de duas casas e arredonda meio
 * centavo para cima pelos dígitos do texto ("1,005" vira 101).
 */
export function centavosDePlanilha(texto: string): number {
  const limpo = texto.trim().replace(/\s/g, "").replace(/R\$/i, "");
  const normal =
    limpo.includes(",") && limpo.includes(".")
      ? limpo.replace(/\./g, "").replace(",", ".")
      : limpo.replace(",", ".");
  const m = /^(\d*)(?:\.(\d*))?$/.exec(normal);
  if (!m || !(m[1] || m[2])) return Number.NaN;
  const casas = (m[2] ?? "").padEnd(3, "0");
  const centavos = Number(m[1] || "0") * 100 + Number(casas.slice(0, 2)) + (casas[2] >= "5" ? 1 : 0);
  return centavos <= MAXIMO_ENTRADA_CENTAVOS ? centavos : Number.NaN;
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

/** Quantidade digitada: "1,5", "1.5" e "1.500" (milhar). NaN para texto inválido. */
export function quantidadeDoTexto(texto: string): number {
  const limpo = texto.trim();
  if (!/^-?[\d.,]*\d[.,]?$/.test(limpo)) return Number.NaN;
  const milhar = limpo.includes(",") || /^-?\d{1,3}(\.\d{3})+$/.test(limpo);
  return Number((milhar ? limpo.replace(/\./g, "") : limpo).replace(",", "."));
}
