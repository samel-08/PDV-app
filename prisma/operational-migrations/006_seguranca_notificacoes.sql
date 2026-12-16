-- v5: segundo fator do Super Admin, notificações da empresa, configuração da
-- plataforma e finalidade do token de senha. Somente acréscimos.
-- CreateTable
CREATE TABLE "SegundoFatorAdmin" (
    "usuarioId" TEXT NOT NULL PRIMARY KEY,
    "segredoCifrado" TEXT NOT NULL,
    "ativadoEm" DATETIME,
    "ultimoPasso" INTEGER,
    "criadoEm" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" DATETIME NOT NULL,
    CONSTRAINT "SegundoFatorAdmin_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CodigoRecuperacaoAdmin" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "usuarioId" TEXT NOT NULL,
    "codigoHash" TEXT NOT NULL,
    "usadoEm" DATETIME,
    "criadoEm" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CodigoRecuperacaoAdmin_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "NotificacaoEmpresa" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "empresaId" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "titulo" TEXT NOT NULL,
    "mensagem" TEXT NOT NULL,
    "link" TEXT,
    "criadaEm" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lidaEm" DATETIME,
    "lidaPor" TEXT,
    "emailEnviadoEm" DATETIME,
    "emailTentativas" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "NotificacaoEmpresa_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ConfiguracaoPlataforma" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "avisoDias" INTEGER NOT NULL,
    "toleranciaDias" INTEGER NOT NULL,
    "atualizadoPor" TEXT,
    "atualizadoEm" DATETIME NOT NULL
);

-- AlterTable (coluna no fim, sem recriar a tabela)
ALTER TABLE "TokenRedefinicaoSenha" ADD COLUMN "finalidade" TEXT NOT NULL DEFAULT 'REDEFINICAO';

-- CreateIndex
CREATE UNIQUE INDEX "CodigoRecuperacaoAdmin_codigoHash_key" ON "CodigoRecuperacaoAdmin"("codigoHash");

-- CreateIndex
CREATE INDEX "CodigoRecuperacaoAdmin_usuarioId_idx" ON "CodigoRecuperacaoAdmin"("usuarioId");

-- CreateIndex
CREATE INDEX "NotificacaoEmpresa_empresaId_lidaEm_idx" ON "NotificacaoEmpresa"("empresaId", "lidaEm");

-- CreateIndex
CREATE INDEX "NotificacaoEmpresa_emailEnviadoEm_idx" ON "NotificacaoEmpresa"("emailEnviadoEm");

-- CreateIndex
CREATE UNIQUE INDEX "NotificacaoEmpresa_empresaId_chave_key" ON "NotificacaoEmpresa"("empresaId", "chave");

