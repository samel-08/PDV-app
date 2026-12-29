/**
 * Importador flexível de produtos — suporte a CSV, XLSX, XLS
 * Com mapeamento manual de colunas e detecção automática inteligente.
 */
import * as XLSX from "xlsx";
import {
  lerEstoqueDaCelula,
  lerPrecoDaCelula,
  separadorDasCelulas,
  type Celula,
} from "@/lib/dinheiro";
import { digitosDoNumero } from "@/lib/numero";
import type { UnidadeMedida } from "@/lib/validators";
import { lerCsv, linhasComVirgulaPartida, normalizeUnidadeMedida, textoDoCsv } from "@/lib/csv-produtos-import";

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
export type LinhaArquivo = { numero: number; celulas: Celula[]; problema?: string };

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
    // Muitos sistemas gravam texto ou HTML com extensão .xls. A leitura do SheetJS
    // para esses casos é americana e transforma "28,90" em 2890.
    const binario = /^(PK|\xD0\xCF|\x09[\x00-\x08])/.test(buffer.toString("latin1", 0, 2));
    if (binario) return parseExcelBuffer(buffer, fileName);
    const texto = textoDoCsv(buffer).replace(/^\uFEFF/, "").trimStart();
    // SYLK, formato antigo de planilha em texto: começa com ID;P e termina com um registro E.
    const planilha = texto.startsWith("<") || (texto.startsWith("ID;P") && /\nE\s*$/.test(texto.slice(-10)));
    if (!planilha) return parseCsvBuffer(buffer, fileName);
    // Os acentos em escape do SYLK (ESC N) só são decodificados a partir dos bytes.
    return parseExcelBuffer(texto.includes("\u001bN") ? buffer : texto, fileName);
  }
  throw new Error(`Formato de arquivo nao suportado: .${ext}. Use .csv, .xlsx ou .xls.`);
}

function parseCsvBuffer(buffer: Buffer, fileName: string): ParsedFile {
  let linhas: ReturnType<typeof lerCsv>;
  try {
    linhas = lerCsv(textoDoCsv(buffer));
  } catch (e) {
    throw new Error(
      `Falha ao interpretar CSV: ${e instanceof Error ? e.message : "erro desconhecido"}`
    );
  }

  const [cabecalho, ...dados] = linhas;
  if (!cabecalho) {
    throw new Error("Arquivo vazio ou sem dados.");
  }

  const headers = cabecalho.celulas.map((c) => c.texto);
  return { headers, rows: dados, totalRows: dados.length, fileName };
}

/**
 * Guarda os dois lados da célula numérica. O VALOR serve a preços e estoques: o
 * texto formatado é americano ("1,234.56") e só tem as casas visíveis. O TEXTO
 * serve a códigos e nomes, onde a máscara faz parte do código ("REF0012").
 * Datas e percentuais ficam só como texto: o número interno não é o que se vê.
 */
function lerCelulaExcel(celula: XLSX.CellObject | undefined): Celula {
  // Fórmula que o programa de origem gravou sem calcular: não é uma célula vazia.
  if (celula?.t === "z" && celula.f)
    return { texto: "", problema: "há fórmula sem resultado. Abra e salve o arquivo no Excel" };
  if (!celula || celula.t === "z" || celula.v === undefined) return { texto: "" };
  const texto = String(celula.w ?? celula.v).trim();
  if (celula.t === "e") return { texto, problema: `há célula com erro (${texto})` };
  const formato = String(celula.z ?? "");
  if (typeof celula.v !== "number" || celula.t !== "n") return { texto };
  if (XLSX.SSF.is_date(formato) || formato.includes("%")) return { texto };
  // Código de barras longo aparece como "7.89E+12": aí valem os dígitos.
  if (!/^-?\d(\.\d+)?E[+-]\d+$/.test(texto)) return { texto, numero: celula.v };
  const digitos = digitosDoNumero(celula.v);
  return digitos
    ? { texto: digitos, numero: celula.v }
    : { texto, problema: `"${texto}" tem mais de 15 dígitos e o Excel já perdeu parte deles. Use uma coluna de texto` };
}

const CAMPOS_NUMERICOS = ["precoCusto", "precoVenda", "estoqueAtual", "estoqueMinimo"] as const;

/** Prévia: as colunas de valor mostram o número que será lido, com vírgula decimal. */
export function linhasDaPrevia(rows: LinhaArquivo[], mapping: ColumnMapping): string[][] {
  const numericas = new Set<number | null>(CAMPOS_NUMERICOS.map((campo) => mapping[campo]));
  return rows.map(({ celulas }) =>
    celulas.map(({ texto, numero }, coluna) =>
      numero !== undefined && numericas.has(coluna)
        ? (digitosDoNumero(numero)?.replace(".", ",") ?? texto)
        : texto,
    ),
  );
}

function parseExcelBuffer(conteudo: Buffer | string, fileName: string): ParsedFile {
  // raw: as células de uma tabela HTML ficam como texto e seguem a regra de lib/numero.
  const workbook = XLSX.read(conteudo, {
    type: typeof conteudo === "string" ? "string" : "buffer", raw: true, cellNF: true, sheetStubs: true,
  });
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
    if (celulas.some((c) => c.texto || c.problema)) linhas.push({ numero: r + 1, celulas });
  }

  // O cabeçalho é a primeira linha com texto; antes dela pode haver só fórmulas vazias.
  const inicial = linhas.findIndex((linha) => linha.celulas.some((c) => c.texto));
  const [cabecalho, ...rows] = linhas.slice(Math.max(0, inicial));
  if (inicial < 0) throw new Error("Planilha vazia.");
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
    warnings.push("Campo 'Preço de custo' não mapeado. Será 0 nos produtos novos.");
  }
  if (mapping.estoqueAtual === null) {
    warnings.push("Campo 'Estoque atual' não mapeado. Será 0 nos produtos novos.");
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
  custoMapped: boolean;
  /** Coluna mapeada e célula preenchida: em branco não muda um produto existente. */
  unidadeInformada: boolean;
  statusInformado: boolean;
  codigoBarras: string;
  ativo: boolean;
};

const ATIVO = ["ativo", "ativa", "a", "sim", "s", "yes", "y", "true", "verdadeiro", "1"];
const INATIVO = ["inativo", "inativa", "i", "nao", "n", "no", "false", "falso", "0", "desativado", "desativada"];

/** Vazio vale ativo; texto desconhecido é null, e a linha é recusada. */
function parseStatus(raw: string): boolean | null {
  const v = normalizeForMatch(raw);
  if (!v || ATIVO.includes(v)) return true;
  return INATIVO.includes(v) ? false : null;
}

export function normalizeRows(
  rows: LinhaArquivo[],
  mapping: ColumnMapping,
  /** Colunas do cabeçalho. */
  colunas: number,
): { normalized: NormalizedImportRow[]; errors: ImportResultRow[] } {
  const normalized: NormalizedImportRow[] = [];
  const errors: ImportResultRow[] = [];
  const celulaDe = (linha: LinhaArquivo, field: SystemField): Celula =>
    linha.celulas[mapping[field] ?? -1] ?? { texto: "" };
  // Um peso "0.500" não prova que o preço "1.234" seja decimal: os preços só
  // aceitam a evidência dos próprios preços.
  const separadorEm = (campos: readonly SystemField[]) =>
    separadorDasCelulas(rows.flatMap((linha) => campos.map((f) => celulaDe(linha, f))));
  const decimal = {
    preco: separadorEm(["precoCusto", "precoVenda"]),
    estoque: separadorEm(CAMPOS_NUMERICOS),
  };

  const mapeadas = (...campos: SystemField[]) => campos.flatMap((f) => mapping[f] ?? []);
  const partidas = linhasComVirgulaPartida(rows, colunas, {
    precos: mapeadas("precoCusto", "precoVenda"),
    estoques: mapeadas("estoqueAtual", "estoqueMinimo"),
    unidade: mapping.unidadeMedida,
  });

  for (const linha of rows) {
    const line = linha.numero;
    const getValue = (field: SystemField) => celulaDe(linha, field).texto.trim();

    const nome = getValue("nome");
    if (!nome) {
      // Linha vazia - ignorar silenciosamente
      if (linha.celulas.every((cell) => !cell.texto.trim() && !cell.problema)) continue;
      errors.push({ line, status: "erro", message: "Nome do produto vazio." });
      continue;
    }

    // Vazio vale zero, menos no preço de venda. Valor ilegível recusa a linha:
    // gravar zero no lugar apagaria o custo ou o estoque sem ninguém notar.
    const daLinha = new Set([
      linha.problema ?? partidas.get(linha),
      // A coluna do código de barras não é gravada: um erro nela não afeta o produto.
      ...Object.entries(mapping).map(([campo, coluna]) =>
        campo === "codigoBarras" ? undefined : linha.celulas[coluna ?? -1]?.problema,
      ),
    ]);
    const problemas = [...daLinha].filter((problema) => problema !== undefined);
    const ler = (field: SystemField, rotulo: string, leitor: typeof lerPrecoDaCelula, obrigatorio = false) => {
      const celula = celulaDe(linha, field);
      if (celula.problema || (!obrigatorio && !celula.texto.trim() && celula.numero === undefined)) return 0;
      const { valor, erro } = leitor(celula, leitor === lerPrecoDaCelula ? decimal.preco : decimal.estoque);
      if (erro !== null) problemas.push(`${rotulo}: ${erro}`);
      return valor ?? 0;
    };
    const precoVendaCentavos = ler("precoVenda", "Preço de venda", lerPrecoDaCelula, true);
    const precoCustoCentavos = ler("precoCusto", "Preço de custo", lerPrecoDaCelula);
    const estoqueAtual = ler("estoqueAtual", "Estoque atual", lerEstoqueDaCelula);
    const estoqueMinimo = ler("estoqueMinimo", "Estoque mínimo", lerEstoqueDaCelula);
    const unidadeMedida = normalizeUnidadeMedida(getValue("unidadeMedida"));
    if (!unidadeMedida) problemas.push(`Unidade "${getValue("unidadeMedida")}" não reconhecida. Use KG, UN, CX ou G`);
    const ativo = parseStatus(getValue("status"));
    if (ativo === null) problemas.push(`Status "${getValue("status")}" não reconhecido. Use ativo ou inativo, ou deixe a coluna sem mapear`);
    if (problemas.length || !unidadeMedida || ativo === null) {
      errors.push({ line, status: "erro", message: `"${nome}" não foi importado. ${problemas.join("; ")}` });
      continue;
    }

    const codigo = getValue("codigo").slice(0, 64);
    const categoria = getValue("categoria") || "Sem categoria";
    const mapeado = (field: SystemField) => mapping[field] !== null && mapping[field] !== undefined;
    const codigoBarras = getValue("codigoBarras").slice(0, 64);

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
      estoqueAtualMapped: mapeado("estoqueAtual"),
      estoqueMinimoMapped: mapeado("estoqueMinimo"),
      custoMapped: mapeado("precoCusto"),
      unidadeInformada: getValue("unidadeMedida") !== "",
      statusInformado: getValue("status") !== "",
      codigoBarras,
      ativo,
    });
  }

  return { normalized, errors };
}
