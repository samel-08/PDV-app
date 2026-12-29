/**
 * Suíte PostgreSQL: npm run test:postgres (PDV_TEST_POSTGRES_URL obrigatório).
 * 1. cria a origem SQLite de teste com o cliente SQLite;
 * 2. gera o cliente PostgreSQL e roda integração da plataforma + transferência,
 *    cada uma num schema descartável (removido ao final);
 * 3. SEMPRE restaura o cliente SQLite, mesmo em falha.
 * Por segurança só aceita servidor local, salvo PDV_TEST_POSTGRES_PERMITIR_REMOTO=true
 * (use apenas um banco de testes vazio e dedicado, nunca produção).
 */
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { resolve } from "node:path";

const url = process.env.PDV_TEST_POSTGRES_URL;
if (!url) {
  console.error("Defina PDV_TEST_POSTGRES_URL (ex.: servidor local de testes; veja docs/postgresql-producao.md).");
  process.exit(1);
}
const host = new URL(url).hostname;
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host) && process.env.PDV_TEST_POSTGRES_PERMITIR_REMOTO !== "true") {
  console.error(`Recusado: ${host} não é local. Testes nunca devem rodar contra bancos reais.`);
  process.exit(1);
}
const origem = resolve("work/postgres-tests/origem.db");
const env = { ...process.env, PDV_TEST_SQLITE_ORIGEM: origem };
const tsx = resolve("node_modules/tsx/dist/cli.mjs");
function run(args, extra = {}) {
  const r = spawnSync(process.execPath, args, { stdio: "inherit", env: { ...env, ...extra } });
  return r.status ?? 1;
}
const gerar = (provedor) => run(["scripts/db/prisma-generate.mjs"], { PDV_DB_PROVIDER: provedor });

let status = gerar("sqlite") || run([tsx, "tests/postgres/fixture-sqlite.ts"], { DATABASE_URL: `file:${origem.replaceAll("\\", "/")}` });
if (!status) {
  try {
    status =
      gerar("postgresql") ||
      run([tsx, "--test", "--test-concurrency=1", "tests/postgres/instalador.test.ts", "tests/postgres/centavos.test.ts", "tests/operational/operacao.test.ts", "tests/operational/importacao.test.ts", "tests/plataforma/plataforma.test.ts", "tests/plataforma/funcionarios.test.ts", "tests/plataforma/recuperacao.test.ts", "tests/plataforma/sessoes-simultaneas.test.ts", "tests/plataforma/notificacoes.test.ts", "tests/plataforma/segundo-fator.test.ts", "tests/postgres/transferencia.test.ts"]);
  } finally {
    if (gerar("sqlite")) status ||= 1;
    rmSync(resolve("work/postgres-tests"), { recursive: true, force: true });
  }
}
process.exit(status);
