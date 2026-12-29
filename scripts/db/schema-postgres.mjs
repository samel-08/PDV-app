/**
 * Gera prisma/postgresql/schema.prisma a partir do schema canônico (SQLite).
 * Uma única fonte de verdade: nunca edite o arquivo gerado à mão.
 * Também mantém prisma/postgresql/migrations/manifest.json (checksums das
 * migrações versionadas conferidos pelo instalador scripts/db/postgres.ts).
 * Uso: node scripts/db/schema-postgres.mjs [--check | --manifest]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createHash } from "node:crypto";

const origem = resolve("prisma/schema.prisma");
const destino = resolve("prisma/postgresql/schema.prisma");
const lf = (texto) => texto.replace(/\r\n/g, "\n");

export function gerarSchemaPostgres(fonte) {
  let texto = lf(fonte);
  const trocar = (antigo, novo) => {
    if (!texto.includes(antigo)) throw new Error(`Trecho não encontrado no schema: ${antigo}`);
    texto = texto.replace(antigo, novo);
  };
  trocar('provider = "sqlite"', 'provider = "postgresql"');
  // Valor da mensalidade: NUMERIC exato em vez do decimal genérico (65,30).
  trocar("  valor       Decimal\n", "  valor       Decimal   @db.Decimal(12, 2)\n");
  return (
    "// GERADO por scripts/db/schema-postgres.mjs a partir de prisma/schema.prisma.\n" +
    "// Não edite: altere o schema canônico e gere novamente.\n\n" +
    texto
  );
}

const pasta = resolve("prisma/postgresql/migrations");
const manifestoArquivo = resolve(pasta, "manifest.json");
const hash = (texto) => createHash("sha256").update(lf(texto)).digest("hex");
/** Versão lógica do schema; acompanha SCHEMA_VERSION de scripts/db/migrate.ts. */
const MIGRACOES = [
  { versao: 4, arquivo: "0001_v4.sql" },
  { versao: 5, arquivo: "0002_v5.sql" },
  { versao: 6, arquivo: "0003_v6.sql" },
  { versao: 6, arquivo: "0004_v6_envios.sql" },
];

function manifestoEsperado(schemaGerado) {
  return {
    versao: MIGRACOES.at(-1).versao,
    schema: hash(schemaGerado),
    migracoes: MIGRACOES.map((m) => ({
      ...m,
      sha256: hash(readFileSync(resolve(pasta, m.arquivo), "utf8")),
    })),
  };
}

const gerado = gerarSchemaPostgres(readFileSync(origem, "utf8"));
if (process.argv.includes("--manifest")) {
  writeFileSync(manifestoArquivo, JSON.stringify(manifestoEsperado(gerado), null, 2) + "\n");
  console.log("Gerado prisma/postgresql/migrations/manifest.json");
  process.exit(0);
}
if (process.argv.includes("--check")) {
  let atual = "";
  try {
    atual = lf(readFileSync(destino, "utf8"));
  } catch {
    /* ausente */
  }
  if (atual !== gerado) {
    console.error("prisma/postgresql/schema.prisma está desatualizado. Rode npm run db:schema:postgres.");
    process.exit(1);
  }
  let manifesto = null;
  try {
    manifesto = JSON.parse(readFileSync(manifestoArquivo, "utf8"));
  } catch {
    /* ausente */
  }
  if (JSON.stringify(manifesto) !== JSON.stringify(manifestoEsperado(gerado))) {
    console.error(
      "Manifesto PostgreSQL desatualizado: gere a migração (prisma migrate diff) e rode node scripts/db/schema-postgres.mjs --manifest.",
    );
    process.exit(1);
  }
  console.log("Schema PostgreSQL e manifesto em dia.");
} else {
  writeFileSync(destino, gerado);
  console.log("Gerado prisma/postgresql/schema.prisma");
}
