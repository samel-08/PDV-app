-- Versão 3: sessões revogáveis do painel da plataforma (SUPER_ADMIN).
-- Não altera tabelas operacionais nem dados existentes.
CREATE TABLE "SessaoAdmin" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "usuarioId" TEXT NOT NULL,
    "criadaEm" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiraEm" DATETIME NOT NULL,
    "revogadaEm" DATETIME,
    CONSTRAINT "SessaoAdmin_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "SessaoAdmin_usuarioId_expiraEm_idx" ON "SessaoAdmin"("usuarioId", "expiraEm");
