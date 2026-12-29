/**
 * Regra única de leitura de números digitados ou vindos de planilhas, sempre
 * pelos dígitos do texto. O separador nunca é descartado para "fazer caber":
 *
 * - com os dois separadores, o último é o decimal: "1.234,56" e "1,234.56";
 * - repetido, é milhar: "1.234.567";
 * - sozinho, é decimal: "1,5", "1.5", "0,500" e "0.500";
 * - sozinho e seguido de exatamente três dígitos ("1.500"), pode ser as duas
 *   coisas. Quem chama diz como resolver; sem resposta, o texto é AMBÍGUO e deve
 *   ser recusado, nunca adivinhado.
 *
 * Milhar só vale com grupos corretos e sem zero à esquerda ("0.500" é decimal).
 */
export type Separador = "," | ".";
export type Leitura =
  | { tipo: "numero" | "ambiguo"; negativo: boolean; inteiro: string; fracao: string }
  | { tipo: "invalido" };
/** Papel de um separador único seguido de três dígitos; null quando não dá para saber. */
export type GrupoDeTres = (separador: Separador) => "decimal" | "milhar" | null;
/** Resultado de um campo: o valor, ou a mensagem para mostrar à pessoa. */
export type Lido = { valor: number; erro: null } | { valor: null; erro: string };

/** Maior quantidade de uma venda e maior saldo de estoque aceitos. */
export const MAXIMO_QUANTIDADE_VENDA = 1_000_000;
export const MAXIMO_ESTOQUE = 1_000_000_000;

const INVALIDO: Leitura = { tipo: "invalido" };
const PRIMEIRO_GRUPO = /^[1-9]\d{0,2}$/;
const outro = (separador: Separador): Separador => (separador === "," ? "." : ",");
const milhar = ([primeiro, ...grupos]: string[]) =>
  PRIMEIRO_GRUPO.test(primeiro) && grupos.every((grupo) => /^\d{3}$/.test(grupo));

export function lerNumero(texto: string, grupoDeTres: GrupoDeTres): Leitura {
  const limpo = texto.trim();
  const negativo = limpo.startsWith("-");
  const corpo = negativo ? limpo.slice(1) : limpo;
  if (!/^[\d.,]*\d[\d.,]*$/.test(corpo)) return INVALIDO;
  const numero = (inteiro: string, fracao = ""): Leitura => ({
    tipo: "numero",
    negativo,
    inteiro: inteiro || "0",
    fracao,
  });
  const posicao = Math.max(corpo.lastIndexOf(","), corpo.lastIndexOf("."));
  if (posicao < 0) return numero(corpo);
  const ultimo = corpo[posicao] as Separador;
  const inteiro = corpo.slice(0, posicao);
  const fracao = corpo.slice(posicao + 1);
  if (inteiro.includes(ultimo)) {
    const grupos = corpo.split(ultimo);
    return milhar(grupos) ? numero(grupos.join("")) : INVALIDO;
  }
  if (inteiro.includes(outro(ultimo))) {
    const grupos = inteiro.split(outro(ultimo));
    return milhar(grupos) ? numero(grupos.join(""), fracao) : INVALIDO;
  }
  if (fracao.length === 3 && PRIMEIRO_GRUPO.test(inteiro)) {
    const papel = grupoDeTres(ultimo);
    if (!papel) return { tipo: "ambiguo", negativo, inteiro, fracao };
    if (papel === "milhar") return numero(inteiro + fracao);
  }
  return numero(inteiro, fracao);
}

/**
 * Separador decimal que os próprios textos demonstram ("12,90" mostra vírgula).
 * null quando nenhum demonstra ou quando há dos dois tipos.
 */
export function separadorDecimal(textos: Iterable<string>): Separador | null {
  let achado: Separador | null = null;
  for (const texto of textos) {
    const separadores = texto.match(/[.,]/g) as Separador[] | null;
    if (!separadores || lerNumero(texto, () => null).tipo !== "numero") continue;
    const ultimo = separadores.at(-1)!;
    const repetido = separadores.filter((s) => s === ultimo).length > 1;
    const decimal = repetido ? outro(ultimo) : ultimo;
    if (achado && achado !== decimal) return null;
    achado = decimal;
  }
  return achado;
}

/** Num arquivo que demonstra o separador decimal, "1.500" deixa de ser ambíguo. */
export const conformeArquivo =
  (decimal: Separador | null): GrupoDeTres =>
  (separador) =>
    decimal ? (separador === decimal ? "decimal" : "milhar") : null;

/** Dígitos → inteiro na escala pedida (2 = centavos, 3 = milésimos), meio para cima. */
export function escalar(inteiro: string, fracao: string, casas: number): number {
  const digitos = fracao.padEnd(casas + 1, "0");
  return Number(inteiro + digitos.slice(0, casas)) + (digitos[casas] >= "5" ? 1 : 0);
}

/**
 * Número nativo de planilha → dígitos, com os 15 algarismos significativos que o
 * Excel mostra: 59.699999999999996, resíduo binário de uma fórmula, é 59,7.
 */
export function digitosDoNumero(valor: number): string | null {
  if (!Number.isFinite(valor) || Math.abs(valor) >= 1e15) return null;
  const digitos = String(Number(valor.toPrecision(15)));
  return digitos.includes("e") ? "0" : digitos;
}

const comVirgula = (inteiro: string, fracao: string) => {
  const casas = fracao.replace(/0+$/, "");
  return casas ? `${inteiro},${casas}` : inteiro;
};

/** Explica as duas leituras possíveis de um texto ambíguo e como desfazer a dúvida. */
export function mensagemAmbigua(
  texto: string,
  { negativo, inteiro, fracao }: Extract<Leitura, { inteiro: string }>,
  naPlanilha = false,
) {
  const sinal = negativo ? "-" : "";
  const decimal = sinal + comVirgula(inteiro, fracao);
  const milhares = sinal + inteiro + fracao;
  const saida = naPlanilha
    ? `Use uma célula numérica ou escreva ${milhares} ou ${sinal}${inteiro},${fracao}0.`
    : `Escreva ${decimal} ou ${milhares}.`;
  return `"${texto.trim()}" pode ser ${decimal} ou ${milhares}. ${saida}`;
}

/**
 * Quantidade digitada, em unidades ou quilos, com até três casas (gramas). A
 * vírgula sozinha é sempre decimal; o ponto sozinho também, salvo em "1.500".
 */
export function lerQuantidade(texto: string): Lido {
  const leitura = lerNumero(texto, (separador) => (separador === "," ? "decimal" : null));
  if (leitura.tipo === "invalido")
    return { valor: null, erro: "Informe uma quantidade válida, como 1,5." };
  if (leitura.tipo === "ambiguo") return { valor: null, erro: mensagemAmbigua(texto, leitura) };
  if (/[1-9]/.test(leitura.fracao.slice(3)))
    return { valor: null, erro: "Use no máximo três casas decimais, como 0,125." };
  const valor = escalar(leitura.inteiro, leitura.fracao, 3) / 1000;
  if (valor > MAXIMO_ESTOQUE) return { valor: null, erro: "Quantidade acima do limite permitido." };
  return { valor: leitura.negativo && valor ? -valor : valor, erro: null };
}

/** Quantidade de um item da venda: maior que zero e dentro do limite da API. */
export function lerQuantidadeDeVenda(texto: string): Lido {
  const lido = lerQuantidade(texto);
  if (lido.valor === null) return lido;
  if (lido.valor <= 0) return { valor: null, erro: "A quantidade precisa ser maior que zero." };
  if (lido.valor > MAXIMO_QUANTIDADE_VENDA)
    return { valor: null, erro: "Quantidade acima do limite permitido." };
  return lido;
}

/** Quantidade para um campo editável: vírgula decimal, sem separador de milhar. */
export function quantidadeParaCampo(quantidade: number): string {
  return String(quantidade).replace(".", ",");
}
