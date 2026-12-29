import { empresaId } from "@/lib/tenant-context";
import { gravarCentavos } from "@/lib/dinheiro";
import { prisma } from "@/lib/db";
import { gravarEmLotes } from "@/lib/importar-em-lotes";
import { markupFromPrecos } from "@/lib/produto-precos";
import type {
  CsvImportLogEntry,
  CsvImportResult,
  NormalizedProdutoRow,
} from "@/lib/csv-produtos-import";

type Resultado = { tipo: "importado" | "ignorado" | "erro"; log: CsvImportLogEntry };

/** Importa linhas já normalizadas: categorias upsert, produtos novos apenas (código único). */
export async function importProdutosFromRows(
  rows: NormalizedProdutoRow[],
  initialLogs: CsvImportLogEntry[] = [],
): Promise<CsvImportResult> {
  const existing = await prisma.produto.findMany({ select: { codigo: true } });
  const existingCodes = new Set(existing.map((p) => p.codigo));
  const seenInFile = new Set<string>();
  const ignorados: Resultado[] = [];
  const novos: NormalizedProdutoRow[] = [];
  for (const row of rows) {
    const repetido = seenInFile.has(row.codigo);
    seenInFile.add(row.codigo);
    if (repetido || existingCodes.has(row.codigo))
      ignorados.push({
        tipo: "ignorado",
        log: {
          level: repetido ? "warn" : "info",
          line: row.line,
          message: `Ignorado: código "${row.codigo}" ${repetido ? "repetido no arquivo" : "já existe no cadastro"}.`,
        },
      });
    else novos.push(row);
  }

  const gravados = await gravarEmLotes(novos, {
    gravar: async (tx, row): Promise<Resultado> => {
      const nome = row.categoriaNome.trim().slice(0, 80);
      const categoria =
        nome &&
        (await tx.categoria.upsert({
          where: { empresaId_nome: { empresaId: empresaId(), nome } },
          create: { empresaId: empresaId(), nome },
          update: {},
        }));
      await tx.produto.create({
        data: {
          empresaId: empresaId(),
          codigo: row.codigo,
          nome: row.nome.slice(0, 500),
          ...gravarCentavos({ precoCusto: row.precoCustoCentavos, precoVenda: row.precoVendaCentavos }),
          markupPercent: markupFromPrecos(row.precoCustoCentavos, row.precoVendaCentavos),
          unidadeMedida: row.unidadeMedida,
          categoriaId: categoria ? categoria.id : null,
          ativo: true,
        },
      });
      return { tipo: "importado", log: { level: "info", line: row.line, message: `Importado: ${row.codigo} — ${row.nome}` } };
    },
    recusar: (row, { duplicada, mensagem }): Resultado => ({
      tipo: duplicada ? "ignorado" : "erro",
      log: { level: duplicada ? "info" : "error", line: row.line, message: `"${row.codigo}": ${mensagem}` },
    }),
  });

  const resultados = [...ignorados, ...gravados];
  const total = (tipo: Resultado["tipo"]) => resultados.filter((r) => r.tipo === tipo).length;
  return {
    imported: total("importado"),
    skipped: total("ignorado"),
    // Linhas recusadas na leitura também são erros: o total não pode dizer zero.
    errors: total("erro") + initialLogs.filter((log) => log.level === "error").length,
    logs: [...initialLogs, ...resultados.map((r) => r.log)].sort((a, b) => a.line - b.line),
  };
}
