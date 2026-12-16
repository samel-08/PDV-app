-- PDV Comércio — schema operacional v5 para PostgreSQL (incremento sobre a v4).
-- Gerado por: prisma migrate diff entre o schema PostgreSQL v4 (commit 80c666b) e o v5.
-- Aplicado por scripts/db/postgres.ts numa transação; checksum conferido pelo manifesto.

-- AlterTable
ALTER TABLE "TokenRedefinicaoSenha" ADD COLUMN     "finalidade" TEXT NOT NULL DEFAULT 'REDEFINICAO';

-- CreateTable
CREATE TABLE "SegundoFatorAdmin" (
    "usuarioId" TEXT NOT NULL,
    "segredoCifrado" TEXT NOT NULL,
    "ativadoEm" TIMESTAMP(3),
    "ultimoPasso" INTEGER,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SegundoFatorAdmin_pkey" PRIMARY KEY ("usuarioId")
);

-- CreateTable
CREATE TABLE "CodigoRecuperacaoAdmin" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "codigoHash" TEXT NOT NULL,
    "usadoEm" TIMESTAMP(3),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CodigoRecuperacaoAdmin_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificacaoEmpresa" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "titulo" TEXT NOT NULL,
    "mensagem" TEXT NOT NULL,
    "link" TEXT,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lidaEm" TIMESTAMP(3),
    "lidaPor" TEXT,
    "emailEnviadoEm" TIMESTAMP(3),
    "emailTentativas" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "NotificacaoEmpresa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConfiguracaoPlataforma" (
    "id" TEXT NOT NULL,
    "avisoDias" INTEGER NOT NULL,
    "toleranciaDias" INTEGER NOT NULL,
    "atualizadoPor" TEXT,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConfiguracaoPlataforma_pkey" PRIMARY KEY ("id")
);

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

-- AddForeignKey
ALTER TABLE "SegundoFatorAdmin" ADD CONSTRAINT "SegundoFatorAdmin_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CodigoRecuperacaoAdmin" ADD CONSTRAINT "CodigoRecuperacaoAdmin_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificacaoEmpresa" ADD CONSTRAINT "NotificacaoEmpresa_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;
