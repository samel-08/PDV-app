/**
 * Transferência de um banco SQLite do PDV (mesma versão de schema) para um PostgreSQL recém
 * instalado (npm run db:init com DATABASE_URL PostgreSQL).
 *
 * Segurança:
 * - a origem é aberta somente leitura; integridade e chaves estrangeiras são
 *   conferidas antes de qualquer cópia;
 * - o destino precisa estar na mesma versão de schema e completamente vazio;
 * - tudo acontece em UMA transação no destino; sem `confirmar` (padrão) a
 *   transação é desfeita ao final: a simulação valida a carga sem gravar nada;
 * - a reconciliação (contagens, somas monetárias por empresa e sequência de
 *   vendas) roda dentro da transação; qualquer divergência desfaz tudo.
 * Sessões, tokens de redefinição e controle de tentativas de login não são
 * copiados: após a troca de banco todos entram novamente.
 */
import { DatabaseSync } from "node:sqlite";
import { Prisma, type PrismaClient } from "@prisma/client";
import { CAMPOS_MONETARIOS } from "./centavos";
import { SCHEMA_VERSION } from "./migrate";
import { versaoPostgres } from "./postgres";

/** Tabelas efêmeras recriadas após a troca de banco. */
export const NAO_COPIADAS = new Set([
  "SessaoUsuario",
  "SessaoAdmin",
  "LoginThrottle",
  "TokenRedefinicaoSenha",
]);

/** Todas as colunas em centavos são conferidas na reconciliação (soma por empresa). */
const SOMAS: { tabela: string; campo: string }[] = Object.entries(CAMPOS_MONETARIOS).flatMap(
  ([tabela, campos]) => Object.keys(campos).map((campo) => ({ tabela, campo: `${campo}Centavos` })),
);

/** Colunas legadas em reais que deveriam estar em centavos exatos. */
const MONETARIOS: Record<string, string[]> = Object.fromEntries(
  Object.entries(CAMPOS_MONETARIOS).map(([tabela, campos]) => [tabela, Object.keys(campos)]),
);

type Campo = Prisma.DMMF.Field;
type Modelo = Prisma.DMMF.Model;
type Linha = Record<string, unknown>;

export type RelatorioTransferencia = {
  confirmado: boolean;
  tabelas: { tabela: string; linhas: number }[];
  ignoradas: { tabela: string; linhas: number }[];
  avisos: string[];
};

class Simulacao extends Error {
  constructor(readonly relatorio: RelatorioTransferencia) {
    super("simulação");
  }
}

/** Ordena os modelos para que toda tabela referenciada seja copiada antes. */
export function ordemDeCopia(modelos: readonly Modelo[]): Modelo[] {
  const restantes = new Map(modelos.map((m) => [m.name, m]));
  const ordem: Modelo[] = [];
  while (restantes.size) {
    const pronto = [...restantes.values()].find((m) =>
      m.fields.every(
        (f) =>
          f.kind !== "object" ||
          !f.relationFromFields?.length ||
          f.type === m.name ||
          !restantes.has(f.type),
      ),
    );
    if (!pronto) throw new Error("Dependência circular entre tabelas.");
    ordem.push(pronto);
    restantes.delete(pronto.name);
  }
  return ordem;
}

/** Converte um valor lido do SQLite (formato Prisma) para o tipo do campo. */
export function converter(campo: Campo, valor: unknown): unknown {
  if (valor === null || valor === undefined) return null;
  switch (campo.type) {
    case "DateTime": {
      if (typeof valor === "number" || typeof valor === "bigint")
        return new Date(Number(valor));
      const texto = String(valor);
      if (/^\d+$/.test(texto)) return new Date(Number(texto));
      const iso = texto.includes("T") ? texto : texto.replace(" ", "T");
      const data = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`);
      if (Number.isNaN(data.getTime()))
        throw new Error(`Data inválida em ${campo.name}: ${texto}`);
      return data;
    }
    case "Boolean":
      return valor === true || valor === 1 || valor === BigInt(1) || valor === "1";
    case "Int":
      return Number(valor);
    case "Float":
      return Number(valor);
    case "Decimal":
      return new Prisma.Decimal(Number(valor).toFixed(2));
    default:
      return typeof valor === "bigint" ? Number(valor) : valor;
  }
}

const delegado = (db: Prisma.TransactionClient, modelo: string) =>
  (db as unknown as Record<string, { createMany(a: { data: Linha[] }): Promise<unknown>; count(): Promise<number> }>)[
    modelo.charAt(0).toLowerCase() + modelo.slice(1)
  ];

function centavos(valor: number) {
  return Math.round(valor * 100);
}

export async function transferirSqliteParaPostgres(opcoes: {
  origem: string;
  destino: PrismaClient;
  destinoUrl: string;
  confirmar: boolean;
  lote?: number;
}): Promise<RelatorioTransferencia> {
  const fonte = new DatabaseSync(opcoes.origem, { readOnly: true });
  try {
    const integridade = fonte.prepare("PRAGMA integrity_check").get() as {
      integrity_check?: string;
    };
    if (integridade?.integrity_check !== "ok")
      throw new Error("Origem SQLite falhou no integrity_check.");
    if (fonte.prepare("PRAGMA foreign_key_check").all().length)
      throw new Error("Origem SQLite possui chaves estrangeiras quebradas.");
    const marca = fonte
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = '_PdvSchema'",
      )
      .get();
    const versao = marca
      ? (fonte.prepare("SELECT versao FROM _PdvSchema WHERE id = 1").get() as
          | { versao: number }
          | undefined)?.versao
      : undefined;
    if (versao !== SCHEMA_VERSION)
      throw new Error(
        `Origem SQLite na versão ${versao ?? "desconhecida"}; atualize-a para v${SCHEMA_VERSION} com npm run db:init (gera backup) antes de transferir.`,
      );
    if ((await versaoPostgres(opcoes.destino, opcoes.destinoUrl)) !== SCHEMA_VERSION)
      throw new Error(
        `Destino PostgreSQL sem o schema v${SCHEMA_VERSION}. Rode npm run db:init com a DATABASE_URL do destino.`,
      );

    const modelos = ordemDeCopia(Prisma.dmmf.datamodel.models);
    const lote = opcoes.lote ?? 500;
    try {
      return await opcoes.destino.$transaction(
        async (tx) => {
          const relatorio: RelatorioTransferencia = {
            confirmado: opcoes.confirmar,
            tabelas: [],
            ignoradas: [],
            avisos: [],
          };
          for (const modelo of modelos) {
            const existentes = await delegado(tx, modelo.name).count();
            if (existentes)
              throw new Error(
                `Destino não está vazio: ${modelo.name} já tem ${existentes} linha(s). Nada foi gravado.`,
              );
          }
          for (const modelo of modelos) {
            const linhas = fonte
              .prepare(`SELECT * FROM "${modelo.name}"`)
              .all() as Linha[];
            if (NAO_COPIADAS.has(modelo.name)) {
              relatorio.ignoradas.push({ tabela: modelo.name, linhas: linhas.length });
              continue;
            }
            const escalares = modelo.fields.filter((f) => f.kind !== "object");
            const monetarios = MONETARIOS[modelo.name] ?? [];
            let foraDeCentavos = 0;
            const dados = linhas.map((linha) => {
              const registro: Linha = {};
              for (const campo of escalares) {
                registro[campo.name] = converter(campo, linha[campo.name]);
                const v = registro[campo.name];
                if (
                  monetarios.includes(campo.name) &&
                  typeof v === "number" &&
                  Math.abs(v * 100 - centavos(v)) > 1e-6
                )
                  foraDeCentavos++;
              }
              return registro;
            });
            if (foraDeCentavos)
              relatorio.avisos.push(
                `${modelo.name}: ${foraDeCentavos} linha(s) com valor monetário fora de centavos exatos (copiado sem alteração; revise).`,
              );
            for (let i = 0; i < dados.length; i += lote)
              await delegado(tx, modelo.name).createMany({
                data: dados.slice(i, i + lote),
              });
            relatorio.tabelas.push({ tabela: modelo.name, linhas: dados.length });
          }
          await reconciliar(fonte, tx, relatorio);
          if (!opcoes.confirmar) throw new Simulacao(relatorio);
          return relatorio;
        },
        { maxWait: 10_000, timeout: 30 * 60_000 },
      );
    } catch (error) {
      if (error instanceof Simulacao) return error.relatorio;
      throw error;
    }
  } finally {
    fonte.close();
  }
}

async function reconciliar(
  fonte: DatabaseSync,
  tx: Prisma.TransactionClient,
  relatorio: RelatorioTransferencia,
) {
  for (const { tabela, linhas } of relatorio.tabelas) {
    const destino = await delegado(tx, tabela).count();
    if (destino !== linhas)
      throw new Error(
        `Reconciliação: ${tabela} tem ${linhas} linha(s) na origem e ${destino} no destino.`,
      );
  }
  const conferirSoma = async (tabela: string, campo: string, sqlite: string, postgres: string) => {
    const origem = fonte
      .prepare(`SELECT "empresaId" AS e, SUM(${sqlite}) AS c FROM "${tabela}" GROUP BY "empresaId"`)
      .all() as { e: string; c: number | null }[];
    const destino = await tx.$queryRawUnsafe<{ e: string; c: string | null }[]>(
      `SELECT "empresaId" AS e, SUM(${postgres})::text AS c FROM "${tabela}" GROUP BY "empresaId"`,
    );
    const mapa = new Map(destino.map((d) => [d.e, Number(d.c ?? 0)]));
    for (const linha of origem)
      if (Number(linha.c ?? 0) !== (mapa.get(linha.e) ?? 0))
        throw new Error(
          `Reconciliação: soma de ${tabela}.${campo} diverge na empresa ${linha.e}.`,
        );
  };
  for (const { tabela, campo } of SOMAS)
    await conferirSoma(tabela, campo, `"${campo}"`, `"${campo}"`);
  // Mensalidade: DECIMAL no PostgreSQL.
  await conferirSoma("CobrancaLicenca", "valor", 'ROUND("valor" * 100)', 'ROUND("valor" * 100)');
  const sequencias = await tx.$queryRawUnsafe<{ n: number }[]>(
    `SELECT count(*)::int AS n FROM "Venda" v LEFT JOIN "SequenciaVenda" s ON s."empresaId" = v."empresaId"
     GROUP BY v."empresaId", s."ultimoNumero" HAVING max(v."numero") > coalesce(s."ultimoNumero", 0)`,
  );
  if (sequencias.length)
    throw new Error(
      "Reconciliação: SequenciaVenda menor que o maior número de venda; corrija a origem antes de transferir.",
    );
}
