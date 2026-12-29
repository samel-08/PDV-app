import { parse } from "csv-parse/sync";
import { lerPrecoDaCelula, separadorDasCelulas, type Celula } from "@/lib/dinheiro";
import type { UnidadeMedida } from "@/lib/validators";
import { UNIDADES } from "@/lib/validators";

export type CsvImportLogLevel = "info" | "warn" | "error";

export type CsvImportLogEntry = {
  level: CsvImportLogLevel;
  line: number;
  message: string;
};

export type CsvImportResult = {
  imported: number;
  skipped: number;
  errors: number;
  logs: CsvImportLogEntry[];
};

type ParsedRowKeys = {
  codigo: string;
  nome: string;
  categoria: string;
  custo: string;
  precoVenda: string;
  unidade: string;
};

const HEADER_ALIASES: Record<string, keyof ParsedRowKeys> = {
  codigo: "codigo",
  "código": "codigo",
  ean: "codigo",
  "código de barras": "codigo",
  "codigo de barras": "codigo",
  sku: "codigo",
  nome: "nome",
  descrição: "nome",
  descricao: "nome",
  categoria: "categoria",
  custo: "custo",
  "preço de custo": "custo",
  "preco de custo": "custo",
  "preço de venda": "precoVenda",
  "preco de venda": "precoVenda",
  venda: "precoVenda",
  preço: "precoVenda",
  preco: "precoVenda",
  "unidade de medida": "unidade",
  unidade: "unidade",
  um: "unidade",
};

function normalizeHeaderKey(raw: string): string {
  return raw
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
}

function resolveField(record: Record<string, string>, field: keyof ParsedRowKeys): string {
  for (const [k, v] of Object.entries(record)) {
    const mapped = HEADER_ALIASES[normalizeHeaderKey(k)];
    if (mapped === field) return String(v ?? "").trim();
  }
  return "";
}

/** O Excel em português salva CSV com ponto e vírgula; o cabeçalho mostra qual foi usado. */
export function delimitadorCsv(texto: string): "," | ";" | "\t" {
  // Fora das aspas: "Preço (R$, à vista)" é o nome de uma coluna só.
  const cabecalho = (texto.split(/\r?\n/).find((linha) => linha.trim()) ?? "").replace(/"[^"]*"/g, "");
  const colunas = (separador: string) => cabecalho.split(separador).length;
  if (colunas("\t") > Math.max(colunas(";"), colunas(","))) return "\t";
  return colunas(";") > colunas(",") ? ";" : ",";
}

/** O Excel em português salva CSV em Windows-1252; lido como UTF-8, "Pão" viraria "P\uFFFDo". */
export function textoDoCsv(bytes: Uint8Array): string {
  // "Texto Unicode" do Excel.
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

export type LinhaCsv = { numero: number; celulas: Celula[]; problema?: string };

/** Vírgula decimal sem aspas parte o preço em duas colunas: 28,90 seria lido como 28. */
const COLUNAS_A_MAIS = "há mais colunas que no cabeçalho. Valores com vírgula precisam de aspas";

/**
 * Linhas preenchidas do CSV, com o número que elas têm no arquivo. Num arquivo
 * separado por vírgulas, qualquer célula a mais que o cabeçalho, mesmo vazia,
 * indica colunas deslocadas. Com ponto e vírgula, a vírgula decimal não separa nada.
 */
export function lerCsv(texto: string): LinhaCsv[] {
  const delimiter = delimitadorCsv(texto);
  const linhas = parse(texto, {
    delimiter,
    skip_empty_lines: true,
    trim: true,
    relax_column_count: true,
    bom: true,
    info: true,
    cast: (texto, { quoting }) => ({ texto, solta: delimiter === "," && !quoting }),
  }) as unknown as { record: Celula[]; info: { lines: number } }[];
  const colunas = linhas[0]?.record.length ?? 0;
  return linhas.map(({ record, info }) => ({
    numero: info.lines,
    celulas: record,
    ...(delimiter === "," && record.length > colunas ? { problema: COLUNAS_A_MAIS } : {}),
  }));
}

/** Colunas do arquivo onde a vírgula decimal pode ter partido um número. */
export type ColunasDeValor = { precos: number[]; estoques?: number[]; unidade?: number | null };

const INTEIRO = /^(R\$\s*)?-?(\d+|\d{1,3}(\.\d{3})+)$/i;
const CENTAVOS = /^\d{1,2}$/;
const VIRGULA_PARTIDA =
  "o arquivo é separado por vírgulas e não mostra se elas também são decimais. Salve com ponto e vírgula, use aspas ou ponto decimal (28.00)";

/**
 * Sem aspas, "28,90" ocupa duas células, "28" e "90", e a contagem só denuncia se
 * nenhuma coluna do fim faltar. Uma linha assim só vale com prova de que a vírgula
 * apenas separa colunas:
 * - na própria linha, a unidade (UN, KG) está na coluna dela, à direita do valor; ou
 * - no arquivo, algum preço usa ponto decimal (28.00) ou tem a vírgula entre aspas; ou
 * - toda linha tem exatamente as colunas do cabeçalho, e ao menos uma não pode ter
 *   sido partida: o programa que gerou o arquivo não omite colunas.
 * Uma linha partida com colunas a mais desmente o arquivo. Devolve as linhas a recusar.
 */
export function linhasComVirgulaPartida<L extends { celulas: Celula[] }>(
  linhas: L[],
  colunas: number,
  { precos, estoques = [], unidade }: ColunasDeValor,
): Map<L, string> {
  const valores = [...precos, ...estoques];
  const partida = ({ celulas }: L) => {
    const un = celulas[unidade ?? -1]?.texto;
    const unidadeNoLugar = un && normalizeUnidadeMedida(un) ? (unidade ?? -1) : -1;
    return valores.some((c) => {
      const [inteiro, resto] = [celulas[c], celulas[c + 1]];
      if (!inteiro?.solta || !resto?.solta || unidadeNoLugar > c) return false;
      return INTEIRO.test(inteiro.texto) && CENTAVOS.test(resto.texto);
    });
  };
  const suspeitas = linhas.filter(partida);
  const prova =
    !suspeitas.some((linha) => linha.celulas.length > colunas) &&
    (linhas.some(({ celulas }) => precos.some((c) => celulas[c] && separadorDasCelulas([celulas[c]]) === ".")) ||
      linhas.some(({ celulas }) => valores.some((c) => celulas[c]?.solta === false && celulas[c].texto.includes(","))) ||
      (suspeitas.length < linhas.length && linhas.every(({ celulas }) => celulas.length === colunas)));
  return new Map(prova ? [] : suspeitas.map((linha) => [linha, VIRGULA_PARTIDA]));
}

export function normalizeUnidadeMedida(raw: string): UnidadeMedida | null {
  const u = String(raw ?? "")
    .trim()
    .toUpperCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\.$/, "");
  if (!u) return "UN";
  const map: Record<string, UnidadeMedida> = {
    UN: "UN",
    UND: "UN",
    UNDS: "UN",
    UNI: "UN",
    UNID: "UN",
    UNIDADE: "UN",
    UNIDADES: "UN",
    PC: "UN",
    PCS: "UN",
    PECA: "UN",
    PECAS: "UN",
    KG: "KG",
    KGS: "KG",
    KILO: "KG",
    KILOS: "KG",
    QUILO: "KG",
    QUILOS: "KG",
    QUILOGRAMA: "KG",
    QUILOGRAMAS: "KG",
    G: "G",
    GR: "G",
    GRS: "G",
    GRAMA: "G",
    GRAMAS: "G",
    CX: "CX",
    CXS: "CX",
    CAIXA: "CX",
    CAIXAS: "CX",
  };
  const hit = map[u] ?? (UNIDADES.includes(u as UnidadeMedida) ? (u as UnidadeMedida) : null);
  return hit ?? null;
}

function isRowEmpty(record: Record<string, string>): boolean {
  const codigo = resolveField(record, "codigo");
  const nome = resolveField(record, "nome");
  return !codigo && !nome;
}

export type NormalizedProdutoRow = {
  line: number;
  codigo: string;
  nome: string;
  categoriaNome: string;
  precoCustoCentavos: number;
  precoVendaCentavos: number;
  unidadeMedida: UnidadeMedida;
};

export function parseProdutosCsv(text: string): {
  rows: NormalizedProdutoRow[];
  logs: CsvImportLogEntry[];
} {
  const logs: CsvImportLogEntry[] = [];
  const stripped = text.replace(/^\uFEFF/, "");
  let cabecalho: string[] = [];
  let linhas: { line: number; record: Record<string, string>; problema?: string }[] = [];
  try {
    const [primeira, ...dados] = lerCsv(stripped);
    cabecalho = primeira?.celulas.map((c) => c.texto) ?? [];
    const colunasDe = (...campos: (keyof ParsedRowKeys)[]) =>
      cabecalho.flatMap((coluna, i) => (campos.includes(HEADER_ALIASES[normalizeHeaderKey(coluna)]) ? [i] : []));
    const partidas = linhasComVirgulaPartida(dados, cabecalho.length, {
      precos: colunasDe("custo", "precoVenda"),
      unidade: colunasDe("unidade")[0],
    });
    linhas = dados.map((linha) => ({
      line: linha.numero,
      record: Object.fromEntries(cabecalho.map((coluna, i) => [coluna, linha.celulas[i]?.texto ?? ""])),
      problema: linha.problema ?? partidas.get(linha),
    }));
  } catch (e) {
    logs.push({
      level: "error",
      line: 0,
      message: e instanceof Error ? e.message : "Falha ao interpretar o CSV.",
    });
    return { rows: [], logs };
  }

  if (!linhas.length) {
    logs.push({ level: "warn", line: 0, message: "Nenhuma linha de dados encontrada (após o cabeçalho)." });
    return { rows: [], logs };
  }

  const first = linhas[0]!.record;
  const hasCodigo = resolveField(first, "codigo") !== "" || Object.keys(first).some((h) => HEADER_ALIASES[normalizeHeaderKey(h)] === "codigo");
  const hasNome = resolveField(first, "nome") !== "" || Object.keys(first).some((h) => HEADER_ALIASES[normalizeHeaderKey(h)] === "nome");
  const hasCusto = Object.keys(first).some((h) => HEADER_ALIASES[normalizeHeaderKey(h)] === "custo");
  const hasVenda = Object.keys(first).some((h) => HEADER_ALIASES[normalizeHeaderKey(h)] === "precoVenda");
  if (!hasCodigo || !hasNome || !hasCusto || !hasVenda) {
    logs.push({
      level: "error",
      line: 1,
      message:
        "Cabeçalho do CSV não reconhecido. Use colunas: Código; Nome; Categoria; Custo; Preço de venda; Unidade de medida (nomes podem ter pequenas variações).",
    });
  }

  const decimal = separadorDasCelulas(
    linhas.flatMap(({ record: r }) => [{ texto: resolveField(r, "custo") }, { texto: resolveField(r, "precoVenda") }]),
  );
  const rows: NormalizedProdutoRow[] = [];

  for (const { line, record, problema } of linhas) {
    if (isRowEmpty(record)) {
      logs.push({ level: "info", line, message: "Linha vazia ignorada." });
      continue;
    }

    const codigo = resolveField(record, "codigo");
    const nome = resolveField(record, "nome");
    if (!codigo || !nome) {
      logs.push({ level: "error", line, message: "Linha recusada: código ou nome ausente." });
      continue;
    }
    if (codigo.length > 64) {
      logs.push({ level: "warn", line, message: `Código muito longo (>64). Truncado: ${codigo.slice(0, 64)}` });
    }
    const codigoFinal = codigo.slice(0, 64);
    if (problema) {
      logs.push({ level: "error", line, message: `Linha recusada: "${codigoFinal}", ${problema}.` });
      continue;
    }

    const custo = lerPrecoDaCelula({ texto: resolveField(record, "custo") }, decimal);
    const venda = lerPrecoDaCelula({ texto: resolveField(record, "precoVenda") }, decimal);
    if (custo.valor === null || venda.valor === null) {
      const campos = [custo.erro && `custo: ${custo.erro}`, venda.erro && `preço de venda: ${venda.erro}`];
      logs.push({
        level: "error",
        line,
        message: `Linha recusada: "${codigoFinal}", ${campos.filter(Boolean).join("; ")}`,
      });
      continue;
    }

    const unRaw = resolveField(record, "unidade") || "UN";
    const unidadeMedida = normalizeUnidadeMedida(unRaw);
    if (!unidadeMedida) {
      logs.push({
        level: "error",
        line,
        message: `Linha recusada: "${codigoFinal}", unidade "${unRaw}" não reconhecida. Use KG, UN, CX ou G.`,
      });
      continue;
    }

    rows.push({
      line,
      codigo: codigoFinal,
      nome: nome.slice(0, 200),
      categoriaNome: resolveField(record, "categoria"),
      precoCustoCentavos: custo.valor,
      precoVendaCentavos: venda.valor,
      unidadeMedida,
    });
  }

  return { rows, logs };
}
