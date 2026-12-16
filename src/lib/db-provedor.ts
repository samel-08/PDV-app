/**
 * Provedor do banco decidido pela DATABASE_URL. O cliente Prisma é gerado para
 * um provedor por vez (scripts/db/prisma-generate.mjs); este módulo só cobre as
 * poucas diferenças de comportamento entre SQLite e PostgreSQL.
 */
export type ProvedorBanco = "sqlite" | "postgresql";

export function provedorDaUrl(url: string | undefined): ProvedorBanco {
  if (url?.startsWith("file:")) return "sqlite";
  if (url && /^postgres(ql)?:\/\//.test(url)) return "postgresql";
  throw new Error(
    "DATABASE_URL deve começar com file: (SQLite) ou postgresql:// (PostgreSQL).",
  );
}

export function provedorAtual(): ProvedorBanco {
  return provedorDaUrl(process.env.DATABASE_URL);
}

/**
 * Filtro "contém" sem diferenciar maiúsculas. No SQLite o LIKE já ignora caixa
 * (ASCII); no PostgreSQL o contains do Prisma diferencia, então usamos
 * mode: "insensitive" (ILIKE). O tipo declarado é o comum aos dois clientes.
 */
export function contemTexto(valor: string): { contains: string } {
  return provedorAtual() === "postgresql"
    ? ({ contains: valor, mode: "insensitive" } as { contains: string })
    : { contains: valor };
}
