/**
 * Conferência da migração monetária v6 (reais em Float → centavos inteiros).
 *
 * O mesmo diagnóstico roda duas vezes na transação da migração: antes, sobre as
 * colunas em reais, e depois, sobre as colunas em centavos. A migração só é
 * confirmada se os dois resultados forem idênticos: mesmas linhas, mesmas somas
 * por empresa e as mesmas divergências que a base já tinha.
 *
 * Divergências que já existiam (valor com fração de centavo, venda cujos itens
 * não somam o total...) bloqueiam a atualização e são listadas. Depois de
 * revisar a lista, o operador pode aceitá-las: nada do histórico é corrigido ou
 * recalculado, e os reais originais permanecem gravados.
 */
import type { ProvedorBanco } from "../../src/lib/db-provedor";

/** Campos monetários operacionais; `true` = aceita nulo. */
export const CAMPOS_MONETARIOS = {
  Produto: { precoCusto: false, precoVenda: false },
  CaixaSessao: {
    valorInicial: false,
    saldoFinalEsperado: true,
    saldoFinalInformado: true,
    diferenca: true,
  },
  Venda: { total: false, valorRecebido: false, troco: false },
  ItensVenda: { precoUnitario: false, precoCustoSnapshot: false, subtotal: false },
  PagamentoVenda: { valor: false },
  MovimentacaoCaixa: { valor: false },
} as const satisfies Record<string, Record<string, boolean>>;

const LIMITE = 2_147_483_647;
const MAXIMO_LISTADO = 500;

export type Consulta = (sql: string) => Promise<Record<string, unknown>[]>;
export type Modo = "reais" | "centavos";

export type ValorFracionado = {
  tabela: string;
  campo: string;
  id: string;
  empresaId: string;
  valor: number;
  centavos: number;
};
export type Divergencia = {
  regra: "ITENS_TOTAL" | "PAGAMENTOS_RECEBIDO" | "TROCO" | "CAIXA_ESPERADO" | "CAIXA_DIFERENCA";
  id: string;
  empresaId: string;
  esperado: number;
  gravado: number;
};
export type Soma = {
  tabela: string;
  campo: string;
  empresaId: string;
  linhas: number;
  centavos: number;
};
export type RelatorioCentavos = {
  provedor: ProvedorBanco;
  geradoEm: string;
  /** Divergências anteriores à migração, aceitas explicitamente pelo operador. */
  divergenciasAceitas: boolean;
  totalFracionados: number;
  totalDivergencias: number;
  /** Até 500 linhas de cada; os totais acima contam todas. */
  fracionados: ValorFracionado[];
  divergencias: Divergencia[];
  somas: Soma[];
};

/** A base tem valores que precisam de revisão; nada foi alterado. */
export class CentavosBloqueados extends Error {
  constructor(
    mensagem: string,
    readonly relatorio: RelatorioCentavos,
  ) {
    super(mensagem);
    this.name = "CentavosBloqueados";
  }
}

const campos = () =>
  Object.entries(CAMPOS_MONETARIOS).flatMap(([tabela, lista]) =>
    Object.keys(lista).map((campo) => ({ tabela, campo })),
  );

/** Mesma conversão usada pelas migrações e pelos gatilhos. */
export function sqlCentavos(expressao: string, provedor: ProvedorBanco) {
  return provedor === "postgresql"
    ? `ROUND(${expressao}::numeric * 100)::bigint`
    : `CAST(ROUND(ROUND(${expressao} * 100, 4)) AS INTEGER)`;
}

const limitar = (lista: string[]) =>
  lista.slice(0, 20).join("\n") + (lista.length > 20 ? `\n... e mais ${lista.length - 20}.` : "");

/** Só leitura. `reais` funciona antes da v6; `centavos`, depois dela. */
export async function diagnosticarCentavos(
  consultar: Consulta,
  provedor: ProvedorBanco,
  modo: Modo,
): Promise<RelatorioCentavos> {
  const c = (alias: string, campo: string) =>
    modo === "centavos"
      ? `${alias}."${campo}Centavos"`
      : sqlCentavos(`${alias}."${campo}"`, provedor);

  const fora: string[] = [];
  const fracionados: ValorFracionado[] = [];
  const somas: Soma[] = [];
  for (const { tabela, campo } of campos()) {
    // Antes de converter: um valor fora do inteiro de 32 bits não tem solução automática.
    for (const linha of await consultar(
      `SELECT t."id" AS id FROM "${tabela}" t WHERE ABS(t."${campo}") * 100 > ${LIMITE} ORDER BY t."id"`,
    ))
      fora.push(`${tabela}.${campo} em ${linha.id}`);
  }
  if (fora.length)
    throw new Error(
      `Valores acima de R$ 21.474.836,47 não cabem em centavos inteiros. Corrija antes de atualizar:\n${limitar(fora)}`,
    );
  for (const { tabela, campo } of campos()) {
    for (const linha of await consultar(
      `SELECT t."id" AS id, t."empresaId" AS e, t."${campo}" AS v, ${c("t", campo)} AS c FROM "${tabela}" t
       WHERE ABS(t."${campo}" * 100 - ROUND(t."${campo}" * 100)) > 0.000001 ORDER BY t."id"`,
    ))
      fracionados.push({
        tabela,
        campo,
        id: String(linha.id),
        empresaId: String(linha.e),
        valor: Number(linha.v),
        centavos: Number(linha.c),
      });
    for (const linha of await consultar(
      `SELECT t."empresaId" AS e, COUNT(*) AS n, COALESCE(SUM(${c("t", campo)}), 0) AS s FROM "${tabela}" t
       GROUP BY t."empresaId" ORDER BY t."empresaId"`,
    ))
      somas.push({
        tabela,
        campo,
        empresaId: String(linha.e),
        linhas: Number(linha.n),
        centavos: Number(linha.s),
      });
  }

  const divergencias: Divergencia[] = [];
  const conferir = async (regra: Divergencia["regra"], sql: string) => {
    for (const linha of await consultar(sql))
      divergencias.push({
        regra,
        id: String(linha.id),
        empresaId: String(linha.e),
        esperado: Number(linha.esperado),
        gravado: Number(linha.gravado),
      });
  };
  await conferir(
    "ITENS_TOTAL",
    `SELECT v."id" AS id, v."empresaId" AS e, i.s AS esperado, ${c("v", "total")} AS gravado
     FROM "Venda" v JOIN (SELECT x."vendaId" AS k, SUM(${c("x", "subtotal")}) AS s FROM "ItensVenda" x GROUP BY x."vendaId") i ON i.k = v."id"
     WHERE i.s <> ${c("v", "total")} ORDER BY v."id"`,
  );
  // Vendas anteriores a múltiplos pagamentos não têm linhas em PagamentoVenda.
  await conferir(
    "PAGAMENTOS_RECEBIDO",
    `SELECT v."id" AS id, v."empresaId" AS e, p.s AS esperado, ${c("v", "valorRecebido")} AS gravado
     FROM "Venda" v JOIN (SELECT x."vendaId" AS k, SUM(${c("x", "valor")}) AS s FROM "PagamentoVenda" x GROUP BY x."vendaId") p ON p.k = v."id"
     WHERE p.s <> ${c("v", "valorRecebido")} ORDER BY v."id"`,
  );
  await conferir(
    "TROCO",
    `SELECT v."id" AS id, v."empresaId" AS e, ${c("v", "valorRecebido")} - ${c("v", "total")} AS esperado, ${c("v", "troco")} AS gravado
     FROM "Venda" v WHERE ${c("v", "valorRecebido")} - ${c("v", "total")} <> ${c("v", "troco")} ORDER BY v."id"`,
  );
  await conferir(
    "CAIXA_ESPERADO",
    `SELECT s."id" AS id, s."empresaId" AS e, COALESCE(m.s, 0) AS esperado, ${c("s", "saldoFinalEsperado")} AS gravado
     FROM "CaixaSessao" s LEFT JOIN (SELECT x."caixaSessaoId" AS k, SUM(${c("x", "valor")}) AS s FROM "MovimentacaoCaixa" x GROUP BY x."caixaSessaoId") m ON m.k = s."id"
     WHERE s."saldoFinalEsperado" IS NOT NULL AND COALESCE(m.s, 0) <> ${c("s", "saldoFinalEsperado")} ORDER BY s."id"`,
  );
  await conferir(
    "CAIXA_DIFERENCA",
    `SELECT s."id" AS id, s."empresaId" AS e, ${c("s", "saldoFinalInformado")} - ${c("s", "saldoFinalEsperado")} AS esperado, ${c("s", "diferenca")} AS gravado
     FROM "CaixaSessao" s WHERE s."diferenca" IS NOT NULL
       AND ${c("s", "saldoFinalInformado")} - ${c("s", "saldoFinalEsperado")} <> ${c("s", "diferenca")} ORDER BY s."id"`,
  );
  return {
    provedor,
    geradoEm: new Date().toISOString(),
    divergenciasAceitas: false,
    totalFracionados: fracionados.length,
    totalDivergencias: divergencias.length,
    fracionados: fracionados.slice(0, MAXIMO_LISTADO),
    divergencias: divergencias.slice(0, MAXIMO_LISTADO),
    somas,
  };
}

export function resumoCentavos(relatorio: RelatorioCentavos) {
  return limitar([
    ...relatorio.fracionados.map(
      (f) => `${f.tabela}.${f.campo} em ${f.id}: ${f.valor} (viraria ${f.centavos} centavos)`,
    ),
    ...relatorio.divergencias.map(
      (d) => `${d.regra} em ${d.id}: gravado ${d.gravado}, calculado ${d.esperado} (centavos)`,
    ),
  ]);
}

/**
 * Executa `migrar` entre as duas conferências. Tudo na transação de quem chama:
 * qualquer erro aqui desfaz a migração inteira.
 */
export async function migrarComReconciliacao(
  consultar: Consulta,
  provedor: ProvedorBanco,
  migrar: () => Promise<void>,
  aceitarDivergencias = false,
): Promise<RelatorioCentavos> {
  const antes = await diagnosticarCentavos(consultar, provedor, "reais");
  const pendencias = antes.totalFracionados + antes.totalDivergencias;
  if (pendencias && !aceitarDivergencias)
    throw new CentavosBloqueados(
      `${pendencias} valor(es) da base precisam de revisão antes dos centavos inteiros:\n${resumoCentavos(antes)}\n` +
        "Revise a lista. Para manter o histórico como está e prosseguir, repita com PDV_V6_ACEITAR_DIVERGENCIAS=true.",
      antes,
    );
  await migrar();
  const depois = await diagnosticarCentavos(consultar, provedor, "centavos");
  const chave = (r: RelatorioCentavos) =>
    JSON.stringify([r.totalFracionados, r.totalDivergencias, r.fracionados, r.divergencias, r.somas]);
  if (chave(antes) !== chave(depois))
    throw new Error("Reconciliação falhou: os centavos não conferem com os reais gravados.");
  for (const { tabela, campo } of campos()) {
    const [linha] = await consultar(
      `SELECT COUNT(*) AS n FROM "${tabela}" t WHERE t."${campo}Centavos" <> ${sqlCentavos(`t."${campo}"`, provedor)}
         OR (t."${campo}Centavos" IS NULL) <> (t."${campo}" IS NULL)`,
    );
    if (Number(linha?.n) !== 0) throw new Error(`Reconciliação falhou: ${tabela}.${campo}.`);
  }
  return { ...depois, divergenciasAceitas: pendencias > 0 };
}
