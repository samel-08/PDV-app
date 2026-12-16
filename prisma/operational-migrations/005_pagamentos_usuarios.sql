-- Versão 4: checkout da mensalidade, valor do plano em centavos e redefinição de senha.
-- Só acrescenta colunas anuláveis, uma tabela e índices; dados existentes não mudam.
ALTER TABLE "CobrancaLicenca" ADD COLUMN "canceladaEm" DATETIME;
ALTER TABLE "CobrancaLicenca" ADD COLUMN "chaveIdempotencia" TEXT;
ALTER TABLE "CobrancaLicenca" ADD COLUMN "checkoutUrl" TEXT;
ALTER TABLE "CobrancaLicenca" ADD COLUMN "diasConcedidos" INTEGER;
ALTER TABLE "CobrancaLicenca" ADD COLUMN "estornadaEm" DATETIME;
ALTER TABLE "CobrancaLicenca" ADD COLUMN "metodo" TEXT;
ALTER TABLE "CobrancaLicenca" ADD COLUMN "pixCopiaECola" TEXT;
ALTER TABLE "Plano" ADD COLUMN "valorCentavos" INTEGER;

CREATE TABLE "TokenRedefinicaoSenha" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "usuarioId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "criadoPor" TEXT,
    "criadoEm" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiraEm" DATETIME NOT NULL,
    "usadoEm" DATETIME,
    CONSTRAINT "TokenRedefinicaoSenha_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "TokenRedefinicaoSenha_tokenHash_key" ON "TokenRedefinicaoSenha"("tokenHash");
CREATE INDEX "TokenRedefinicaoSenha_usuarioId_expiraEm_idx" ON "TokenRedefinicaoSenha"("usuarioId", "expiraEm");
CREATE UNIQUE INDEX "CobrancaLicenca_empresaId_chaveIdempotencia_key" ON "CobrancaLicenca"("empresaId", "chaveIdempotencia");
