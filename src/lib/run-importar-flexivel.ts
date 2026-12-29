import { randomBytes } from "node:crypto";
import { empresaId } from "@/lib/tenant-context";
/**
 * Executa a importacao flexivel de produtos no banco.
 * Suporta modos: ignorar existentes / atualizar existentes.
 */
import { gravarCentavos } from "@/lib/dinheiro";
import { prisma } from "@/lib/db";
import { travarProduto } from "@/lib/estoque-service";
import { gravarEmLotes } from "@/lib/importar-em-lotes";
import { markupFromPrecos } from "@/lib/produto-precos";
import type { Transacao } from "@/lib/transacao";
import type {
  NormalizedImportRow,
  ImportResult,
  ImportResultRow,
  ImportMode,
} from "@/lib/importar-produtos-flexivel";

/** Linha com o código definitivo e, se o produto já existe, o id dele. */
type Linha = NormalizedImportRow & { produtoId?: string };

/** Os códigos de um arquivo saem no mesmo milissegundo: quem evita a repetição é o sorteio. */
function generateCodigo(): string {
  return `AUTO-${Date.now().toString(36)}-${randomBytes(6).toString("hex")}`.toUpperCase();
}

async function categoriaDaLinha(tx: Transacao, nome: string): Promise<string | null> {
  if (!nome || nome === "Sem categoria") return null;
  const { id } = await tx.categoria.upsert({
    where: { empresaId_nome: { empresaId: empresaId(), nome } },
    create: { empresaId: empresaId(), nome },
    update: {},
  });
  return id;
}

async function gravar(tx: Transacao, row: Linha): Promise<ImportResultRow> {
  const categoriaId = await categoriaDaLinha(tx, row.categoria);
  if (!row.produtoId) {
    await tx.produto.create({
      data: {
        empresaId: empresaId(),
        codigo: row.codigo,
        nome: row.nome,
        ...gravarCentavos({ precoCusto: row.precoCustoCentavos, precoVenda: row.precoVendaCentavos }),
        markupPercent: markupFromPrecos(row.precoCustoCentavos, row.precoVendaCentavos),
        unidadeMedida: row.unidadeMedida,
        estoqueAtual: row.estoqueAtual,
        estoqueMinimo: row.estoqueMinimo,
        categoriaId,
        ativo: row.ativo,
      },
    });
    return { line: row.line, status: "criado", message: `"${row.codigo}" — ${row.nome}` };
  }
  // Coluna sem mapear não é zero nem "UN": o produto mantém o que tem.
  const custoCentavos = row.custoMapped
    ? row.precoCustoCentavos
    : (await tx.produto.findUniqueOrThrow({ where: { id: row.produtoId } })).precoCustoCentavos;
  await tx.produto.update({
    where: { id: row.produtoId },
    data: {
      empresaId: empresaId(),
      nome: row.nome,
      ...(row.custoMapped ? gravarCentavos({ precoCusto: custoCentavos }) : {}),
      ...gravarCentavos({ precoVenda: row.precoVendaCentavos }),
      markupPercent: markupFromPrecos(custoCentavos, row.precoVendaCentavos),
      ...(row.unidadeInformada ? { unidadeMedida: row.unidadeMedida } : {}),
      ...(row.estoqueAtualMapped ? { estoqueAtual: row.estoqueAtual } : {}),
      ...(row.estoqueMinimoMapped ? { estoqueMinimo: row.estoqueMinimo } : {}),
      ...(categoriaId ? { categoriaId } : {}),
      ...(row.statusInformado ? { ativo: row.ativo } : {}),
    },
  });
  return { line: row.line, status: "atualizado", message: `"${row.codigo}" atualizado.` };
}

export async function importarProdutosFlexivel(
  rows: NormalizedImportRow[],
  mode: ImportMode,
): Promise<ImportResult> {
  const existentes = await prisma.produto.findMany({ select: { id: true, codigo: true } });
  const codeToId = new Map(existentes.map((p) => [p.codigo, p.id]));
  const seenInFile = new Set<string>();
  const ignoradas: ImportResultRow[] = [];
  const linhas: Linha[] = [];
  for (const row of rows) {
    const codigo = row.codigo || generateCodigo();
    const produtoId = codeToId.get(codigo);
    const repetido = seenInFile.has(codigo.toLowerCase());
    seenInFile.add(codigo.toLowerCase());
    if (repetido || (produtoId && mode === "ignorar"))
      ignoradas.push({
        line: row.line,
        status: "ignorado",
        message: repetido ? `Código "${codigo}" repetido no arquivo.` : `Código "${codigo}" já existe.`,
      });
    else linhas.push({ ...row, codigo, produtoId });
  }

  const gravadas = await gravarEmLotes(linhas, {
    // A mesma ordem das vendas: uma venda simultânea espera, em vez de se travarem.
    travar: async (tx, lote) => {
      for (const id of lote.flatMap((row) => row.produtoId ?? []).sort()) await travarProduto(tx, id);
    },
    gravar,
    recusar: (row, { duplicada, mensagem }): ImportResultRow => ({
      line: row.line,
      status: duplicada ? "ignorado" : "erro",
      message: `"${row.codigo}" (${row.nome}): ${mensagem}`,
    }),
  });

  const detalhes = [...ignoradas, ...gravadas].sort((a, b) => a.line - b.line);
  const total = (status: ImportResultRow["status"]) => detalhes.filter((d) => d.status === status).length;
  return {
    totalLinhas: rows.length,
    criados: total("criado"),
    atualizados: total("atualizado"),
    ignorados: total("ignorado"),
    erros: total("erro"),
    detalhes,
  };
}
