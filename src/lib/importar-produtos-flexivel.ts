/**
 * Importador flexível de produtos — suporte a CSV, XLSX, XLS
 * Com mapeamento manual de colunas e detecção automática inteligente.
 */
import * as XLSX from "xlsx";
import { parse as csvParse } from "csv-parse/sync";
import {
  lerEstoqueDaCelula,
  lerPrecoDaCelula,
  separadorDasCelulas,
  type Celula,
} from "@/lib/dinheiro";
import { digitosDoNumero } from "@/lib/numero";
import type { UnidadeMedida } from "@/lib/validators";
import { delimitadorCsv, normalizeUnidadeMedida } from "@/lib/csv-produtos-import";

// --------------- Tipos ---------------

export type SystemField =
  | "codigo"
  | "nome"
  | "categoria"
  | "precoCusto"
  | "precoVenda"
  | "unidadeMedida"
  | "estoqueAtual"
  | "estoqueMinimo"
  | "codigoBarras"
  | "status";

export const SYSTEM_FIELDS: { key: SystemField; label: string; required: boolean }[] = [
  { key: "codigo", label: "Codigo do produto", required: false },
  { key: "nome", label: "Nome/Descricao do produto", required: true },
  { key: "categoria", label: "Categoria", required: false },
  { key: "precoCusto", label: "Preco de custo", required: false },
  { key: "precoVenda", label: "Preco de venda", required: true },
  { key: "unidadeMedida", label: "Unidade de medida", required: false },
  { key: "estoqueAtual", label: "Estoque atual", required: false },
  { key: "estoqueMinimo", label: "Estoque minimo", required: false },
  { key: "codigoBarras", label: "Codigo de barras", required: false },
  { key: "status", label: "Status ativo/inativo", required: false },
];

export type ColumnMapping = Record<SystemField, number | null>; // index of source column or null

/** Linha de dados com o número que ela tem no arquivo, para as mensagens. */
export type LinhaArquivo = { numero: number; celulas: Celula[] };

export type ParsedFile = {
  headers: string[];
  rows: LinhaArquivo[];
  totalRows: number;
  fileName: string;
};

export type ImportMode = "ignorar" | "atualizar";

export type ImportResultRow = {
  line: number;
  status: "criado" | "atualizado" | "ignorado" | "erro";
  message?: string;
};

export type ImportResult = {
  totalLinhas: number;
  criados: number;
  atualizados: number;
  ignorados: number;
  erros: number;
  detalhes: ImportResultRow[];
};

// --------------- Parsing de arquivo ---------------

export function parseFileBuffer(buffer: Buffer, fileName: string): ParsedFile {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";

  if (ext === "csv" || ext === "txt") {
    return parseCsvBuffer(buffer, fileName);
  }
  if (ext === "xlsx" || ext === "xls") {
    return parseExcelBuffer(buffer, fileName);
  }
  throw new Error(`Formato de arquivo nao suportado: .${ext}. Use .csv, .xlsx ou .xls.`);
}

function parseCsvBuffer(buffer: Buffer, fileName: string): ParsedFile {
  const text = buffer.toString("utf8").replace(/^\uFEFF/, "");

  let records: string[][];
  try {
    records = csvParse(text, {
      delimiter: delimitadorCsv(text),
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true,
      bom: true,
    }) as string[][];
  } catch (e) {
    throw new Error(
      `Falha ao interpretar CSV: ${e instanceof Error ? e.message : "erro desconhecido"}`
    );
  }

  if (records.length === 0) {
    throw new Error("Arquivo vazio ou sem dados.");
  }

  const headers = records[0]!.map((h) => h.trim());
  const rows = records
    .slice(1)
    .map((r, i) => ({ numero: i + 2, celulas: r.map((texto) => ({ texto })) }));

  return { headers, rows, totalRows: rows.length, fileName };
}

/**
 * Lê o VALOR guardado na célula numérica, não o texto formatado: o texto segue o
 * formato americano ("1,234.56") e só tem as casas visíveis. Datas e percentuais
 * ficam só como texto, porque o número interno não é o que a pessoa vê.
 */
function lerCelulaExcel(celula: XLSX.CellObject | undefined): Celula {
  if (!celula || celula.v === undefined) return { texto: "" };
  const texto = String(celula.w ?? celula.v).trim();
  const formato = String(celula.z ?? "");
  if (typeof celula.v !== "number" || celula.t !== "n") return { texto };
  if (XLSX.SSF.is_date(formato) || formato.includes("%")) return { texto };
  // "00123" (código com zeros) continua como aparece; valores e códigos de barras
  // longos ("7.89E+12") mostram os dígitos de verdade.
  const digitos = digitosDoNumero(celula.v)?.replace(".", ",");
  return { texto: digitos && /[.,E]/.test(texto) ? digitos : texto, numero: celula.v };
}

function parseExcelBuffer(buffer: Buffer, fileName: string): ParsedFile {
  const workbook = XLSX.read(buffer, { type: "buffer", cellNF: true });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) throw new Error("Arquivo Excel vazio (sem planilhas).");

  const sheet = workbook.Sheets[sheetName]!;
  if (!sheet["!ref"]) throw new Error("Planilha vazia.");
  const { s: inicio, e: fim } = XLSX.utils.decode_range(sheet["!ref"]);
  const colunas = Array.from({ length: fim.c - inicio.c + 1 }, (_, i) =>
    XLSX.utils.encode_col(inicio.c + i),
  );
  const linhas: LinhaArquivo[] = [];
  for (let r = inicio.r; r <= fim.r; r++) {
    const celulas = colunas.map((coluna) => lerCelulaExcel(sheet[`${coluna}${r + 1}`]));
    if (celulas.some((c) => c.texto)) linhas.push({ numero: r + 1, celulas });
  }

  const [cabecalho, ...rows] = linhas;
  if (!cabecalho) throw new Error("Planilha vazia.");
  return { headers: cabecalho.celulas.map((c) => c.texto), rows, totalRows: rows.length, fileName };
}

// --------------- Auto-deteccao de mapeamento ---------------

const ALIASES: Record<SystemField, string[]> = {
  codigo: ["codigo", "código", "cod", "id", "cod produto", "codigo produto", "código produto", "sku"],
  nome: ["nome", "produto", "descricao", "descrição", "nome produto", "desc", "nome/descricao"],
  categoria: ["categoria", "grupo", "cat", "tipo", "familia", "família"],
  precoCusto: ["custo", "preco de custo", "preço de custo", "preco custo", "preço custo", "valor custo", "p.custo"],
  precoVenda: ["venda", "preco de venda", "preço de venda", "preco venda", "preço venda", "valor", "preco", "preço", "p.venda", "valor venda"],
  unidadeMedida: ["unidade", "unidade de medida", "un", "um", "medida"],
  estoqueAtual: ["estoque", "estoque atual", "quantidade", "qtd", "qtde", "saldo"],
  estoqueMinimo: ["estoque minimo", "estoque mínimo", "est min", "est. min", "minimo", "mínimo"],
  codigoBarras: ["ean", "gtin", "codigo de barras", "código de barras", "barras", "ean13", "cod barras"],
  status: ["ativo", "status", "situacao", "situação", "ativo/inativo"],
};

function normalizeForMatch(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9 /]/g, "")
    .replace(/\s+/g, " ");
}

export function autoDetectMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {
    codigo: null,
    nome: null,
    categoria: null,
    precoCusto: null,
    precoVenda: null,
    unidadeMedida: null,
    estoqueAtual: null,
    estoqueMinimo: null,
    codigoBarras: null,
    status: null,
  };

  const usedIndices = new Set<number>();

  // Priorizar campos com matches mais específicos primeiro
  const fieldOrder: SystemField[] = [
    "codigoBarras",
    "precoCusto",
    "precoVenda",
    "estoqueMinimo",
    "estoqueAtual",
    "unidadeMedida",
    "categoria",
    "nome",
    "codigo",
    "status",
  ];

  for (const field of fieldOrder) {
    const aliases = ALIASES[field];
    for (let i = 0; i < headers.length; i++) {
      if (usedIndices.has(i)) continue;
      const normalized = normalizeForMatch(headers[i]!);
      if (aliases.some((a) => normalizeForMatch(a) === normalized)) {
        mapping[field] = i;
        usedIndices.add(i);
        break;
      }
    }
  }

  return mapping;
}

// --------------- Validacao de mapeamento ---------------

export type MappingValidation = {
  valid: boolean;
  errors: string[];
  warnings: string[];
};

export function validateMapping(mapping: ColumnMapping): MappingValidation {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (mapping.nome === null) {
    errors.push("Campo obrigatorio 'Nome/Descricao do produto' nao foi mapeado.");
  }
  if (mapping.precoVenda === null) {
    errors.push("Campo obrigatorio 'Preco de venda' nao foi mapeado.");
  }

  if (mapping.codigo === null) {
    warnings.push("Campo recomendado 'Codigo do produto' nao mapeado. Sera gerado automaticamente.");
  }
  if (mapping.categoria === null) {
    warnings.push("Campo 'Categoria' nao mapeado. Sera usada 'Sem categoria'.");
  }
  if (mapping.precoCusto === null) {
    warnings.push("Campo 'Preco de custo' nao mapeado. Sera usado 0.");
  }
  if (mapping.estoqueAtual === null) {
    warnings.push("Campo 'Estoque atual' nao mapeado. Sera usado 0.");
  }

  return { valid: errors.length === 0, errors, warnings };
}

// --------------- Normalizacao de linhas ---------------

export type NormalizedImportRow = {
  line: number;
  codigo: string;
  nome: string;
  categoria: string;
  precoCustoCentavos: number;
  precoVendaCentavos: number;
  unidadeMedida: UnidadeMedida;
  estoqueAtual: number;
  estoqueMinimo: number;
  estoqueAtualMapped: boolean;
  estoqueMinimoMapped: boolean;
  codigoBarras: string;
  ativo: boolean;
};

function parseStatus(raw: string): boolean {
  const v = raw.trim().toLowerCase();
  if (["inativo", "não", "nao", "false", "0", "n", "no"].includes(v)) return false;
  return true; // default ativo
}

export function normalizeRows(
  rows: LinhaArquivo[],
  mapping: ColumnMapping
): { normalized: NormalizedImportRow[]; errors: ImportResultRow[] } {
  const normalized: NormalizedImportRow[] = [];
  const errors: ImportResultRow[] = [];
  const celulaDe = (linha: LinhaArquivo, field: SystemField): Celula =>
    linha.celulas[mapping[field] ?? -1] ?? { texto: "" };
  const decimal = separadorDasCelulas(
    rows.flatMap((linha) =>
      (["precoCusto", "precoVenda", "estoqueAtual", "estoqueMinimo"] as const).map((f) => celulaDe(linha, f)),
    ),
  );

  for (const linha of rows) {
    const line = linha.numero;
    const getValue = (field: SystemField) => celulaDe(linha, field).texto.trim();

    const nome = getValue("nome");
    if (!nome) {
      // Linha vazia - ignorar silenciosamente
      if (linha.celulas.every((cell) => !cell.texto.trim())) continue;
      errors.push({ line, status: "erro", message: "Nome do produto vazio." });
      continue;
    }

    // Vazio vale zero, menos no preço de venda. Valor ilegível recusa a linha:
    // gravar zero no lugar apagaria o custo ou o estoque sem ninguém notar.
    const problemas: string[] = [];
    const ler = (field: SystemField, rotulo: string, leitor: typeof lerPrecoDaCelula, obrigatorio = false) => {
      const celula = celulaDe(linha, field);
      if (!obrigatorio && !celula.texto.trim()) return 0;
      const { valor, erro } = leitor(celula, decimal);
      if (erro !== null) problemas.push(`${rotulo}: ${erro}`);
      return valor ?? 0;
    };
    const precoVendaCentavos = ler("precoVenda", "Preço de venda", lerPrecoDaCelula, true);
    const precoCustoCentavos = ler("precoCusto", "Preço de custo", lerPrecoDaCelula);
    const estoqueAtual = ler("estoqueAtual", "Estoque atual", lerEstoqueDaCelula);
    const estoqueMinimo = ler("estoqueMinimo", "Estoque mínimo", lerEstoqueDaCelula);
    if (problemas.length) {
      errors.push({ line, status: "erro", message: `"${nome}" não foi importado. ${problemas.join("; ")}` });
      continue;
    }

    const unRaw = getValue("unidadeMedida") || "UN";
    const unidadeMedida = normalizeUnidadeMedida(unRaw) ?? "UN";

    const codigo = getValue("codigo").slice(0, 64);
    const categoria = getValue("categoria") || "Sem categoria";
    const estoqueAtualMapped = mapping.estoqueAtual !== null && mapping.estoqueAtual !== undefined;
    const estoqueMinimoMapped = mapping.estoqueMinimo !== null && mapping.estoqueMinimo !== undefined;
    const codigoBarras = getValue("codigoBarras").slice(0, 64);
    const ativo = getValue("status") ? parseStatus(getValue("status")) : true;

    normalized.push({
      line,
      codigo,
      nome: nome.slice(0, 500),
      categoria: categoria.slice(0, 80),
      precoCustoCentavos,
      precoVendaCentavos,
      unidadeMedida,
      estoqueAtual,
      estoqueMinimo,
      estoqueAtualMapped,
      estoqueMinimoMapped,
      codigoBarras,
      ativo,
    });
  }

  return { normalized, errors };
}
