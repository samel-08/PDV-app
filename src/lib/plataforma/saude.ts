/**
 * Verificações de prontidão para orquestrador/proxy. A resposta é deliberadamente
 * grosseira (ok/falha por item): nenhuma versão, mensagem de erro ou segredo.
 */
import { coreDb } from "@/lib/db-core";
import { SCHEMA_VERSION } from "@/lib/versao-schema";

type Item = "ok" | "falha";

/** Problemas de configuração que impedem um deploy comercial seguro. */
export function problemasDeConfiguracao(env = process.env): string[] {
  const problemas: string[] = [];
  if ((env.PDV_SESSION_SECRET ?? "").length < 32) problemas.push("PDV_SESSION_SECRET");
  if (env.NODE_ENV === "production") {
    if (!env.APP_ORIGIN?.startsWith("https://")) problemas.push("APP_ORIGIN");
    if (env.PDV_COOKIE_SECURE !== "true") problemas.push("PDV_COOKIE_SECURE");
    if (env.PDV_PAGAMENTO_SIMULADO?.trim().toLowerCase() === "true")
      problemas.push("PDV_PAGAMENTO_SIMULADO");
    if (env.DATABASE_URL?.startsWith("file:") && env.PDV_PERMITIR_SQLITE_PRODUCAO !== "true")
      problemas.push("DATABASE_URL");
    // Chave dos dados cifrados (segundo fator do painel), separada da chave das sessões.
    const chaveDados = env.PDV_CHAVE_DADOS ?? "";
    if (
      env.PDV_ADMIN_2FA_OBRIGATORIO?.trim().toLowerCase() !== "false" &&
      (chaveDados.length < 32 || chaveDados === env.PDV_SESSION_SECRET)
    )
      problemas.push("PDV_CHAVE_DADOS");
  }
  return problemas;
}

export async function verificarProntidao() {
  let banco: Item = "falha";
  let schema: Item = "falha";
  try {
    await coreDb.$queryRawUnsafe("SELECT 1");
    banco = "ok";
    const linhas = await coreDb.$queryRawUnsafe<{ versao: number }[]>(
      'SELECT versao FROM "_PdvSchema" WHERE id = 1',
    );
    if (Number(linhas[0]?.versao) === SCHEMA_VERSION) schema = "ok";
  } catch {
    // Detalhes ficam fora da resposta pública.
  }
  const configuracao: Item = problemasDeConfiguracao().length ? "falha" : "ok";
  const pronto = banco === "ok" && schema === "ok" && configuracao === "ok";
  return { pronto, verificacoes: { banco, schema, configuracao } };
}
