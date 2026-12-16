-- PDV Comércio — schema operacional v4 para PostgreSQL (instalação nova).
-- Gerado por: prisma migrate diff --from-empty --to-schema-datamodel prisma/postgresql/schema.prisma
-- Aplicado por scripts/db/postgres.ts dentro de uma única transação. Não edite à mão:
-- o checksum é conferido pelo manifesto.

-- CreateTable
CREATE TABLE "Categoria" (
    "empresaId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Categoria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Produto" (
    "empresaId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "precoCusto" DOUBLE PRECISION NOT NULL,
    "precoVenda" DOUBLE PRECISION NOT NULL,
    "markupPercent" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "unidadeMedida" TEXT NOT NULL DEFAULT 'UN',
    "estoqueAtual" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "estoqueMinimo" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "categoriaId" TEXT,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Produto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConfigBalanca" (
    "empresaId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "tamanhoCodigoBarras" INTEGER NOT NULL DEFAULT 13,
    "prefixoIdentificacao" TEXT NOT NULL DEFAULT '',
    "codigoProdutoInicio" INTEGER NOT NULL DEFAULT 1,
    "codigoProdutoFim" INTEGER NOT NULL DEFAULT 6,
    "pesoValorInicio" INTEGER NOT NULL DEFAULT 7,
    "pesoValorFim" INTEGER NOT NULL DEFAULT 12,
    "contemTipo" TEXT NOT NULL DEFAULT 'PESO',
    "casasDecimais" INTEGER NOT NULL DEFAULT 3,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConfigBalanca_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConfigSistema" (
    "empresaId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "permitirEstoqueNegativo" BOOLEAN NOT NULL DEFAULT false,
    "nomeFantasia" TEXT,
    "razaoSocial" TEXT,
    "cnpj" TEXT,
    "inscricaoEstadual" TEXT,
    "telefoneWhatsApp" TEXT,
    "enderecoCompleto" TEXT,
    "cidade" TEXT,
    "estado" TEXT,
    "cep" TEXT,
    "mensagemRodapeCupom" TEXT,
    "observacaoCupom" TEXT,

    CONSTRAINT "ConfigSistema_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CaixaSessao" (
    "operadorId" TEXT,
    "empresaId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "abertoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fechadoEm" TIMESTAMP(3),
    "valorInicial" DOUBLE PRECISION NOT NULL,
    "saldoFinalEsperado" DOUBLE PRECISION,
    "saldoFinalInformado" DOUBLE PRECISION,
    "diferenca" DOUBLE PRECISION,
    "status" TEXT NOT NULL DEFAULT 'ABERTO',

    CONSTRAINT "CaixaSessao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Venda" (
    "operadorId" TEXT,
    "empresaId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "chaveIdempotencia" TEXT,
    "requisicaoHash" TEXT,
    "numero" INTEGER NOT NULL,
    "total" DOUBLE PRECISION NOT NULL,
    "formaPagamento" TEXT NOT NULL,
    "valorRecebido" DOUBLE PRECISION NOT NULL,
    "troco" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CONCLUIDA',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "caixaSessaoId" TEXT NOT NULL,

    CONSTRAINT "Venda_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ItensVenda" (
    "empresaId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "quantidade" DOUBLE PRECISION NOT NULL,
    "precoUnitario" DOUBLE PRECISION NOT NULL,
    "precoCustoSnapshot" DOUBLE PRECISION NOT NULL,
    "subtotal" DOUBLE PRECISION NOT NULL,
    "vendaId" TEXT NOT NULL,
    "produtoId" TEXT NOT NULL,

    CONSTRAINT "ItensVenda_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PagamentoVenda" (
    "empresaId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "formaPagamento" TEXT NOT NULL,
    "valor" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "vendaId" TEXT NOT NULL,

    CONSTRAINT "PagamentoVenda_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MovimentacaoCaixa" (
    "operadorId" TEXT,
    "empresaId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "valor" DOUBLE PRECISION NOT NULL,
    "descricao" TEXT,
    "referenciaVendaId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "caixaSessaoId" TEXT NOT NULL,

    CONSTRAINT "MovimentacaoCaixa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MovimentacaoEstoque" (
    "operadorId" TEXT,
    "empresaId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "tipo" TEXT NOT NULL,
    "quantidade" DOUBLE PRECISION NOT NULL,
    "motivo" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "produtoId" TEXT NOT NULL,

    CONSTRAINT "MovimentacaoEstoque_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Empresa" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "cnpj" TEXT,
    "email" TEXT,
    "telefone" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ATIVA',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Empresa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Usuario" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "senhaHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ATIVO',
    "roleGlobal" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Usuario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UsuarioEmpresa" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "cargo" TEXT NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UsuarioEmpresa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Plano" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "descricao" TEXT,
    "duracaoDias" INTEGER NOT NULL,
    "valorCentavos" INTEGER,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Plano_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LicencaEmpresa" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "planoId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ATIVA',
    "inicioEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiraEm" TIMESTAMP(3) NOT NULL,
    "motivoBloqueio" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LicencaEmpresa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT,
    "usuarioId" TEXT,
    "createdByRole" TEXT,
    "acao" TEXT NOT NULL,
    "entidade" TEXT,
    "entidadeId" TEXT,
    "detalhes" TEXT,
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CobrancaLicenca" (
    "id" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "planoId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerRef" TEXT,
    "valor" DECIMAL(12,2) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDENTE',
    "vencimento" TIMESTAMP(3),
    "pagoEm" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "metodo" TEXT,
    "checkoutUrl" TEXT,
    "pixCopiaECola" TEXT,
    "diasConcedidos" INTEGER,
    "chaveIdempotencia" TEXT,
    "canceladaEm" TIMESTAMP(3),
    "estornadaEm" TIMESTAMP(3),

    CONSTRAINT "CobrancaLicenca_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookEvent" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "tipo" TEXT,
    "payload" TEXT NOT NULL,
    "processado" BOOLEAN NOT NULL DEFAULT false,
    "erro" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processadoEm" TIMESTAMP(3),

    CONSTRAINT "WebhookEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SessaoUsuario" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "empresaId" TEXT NOT NULL,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiraEm" TIMESTAMP(3) NOT NULL,
    "revogadaEm" TIMESTAMP(3),

    CONSTRAINT "SessaoUsuario_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SessaoAdmin" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiraEm" TIMESTAMP(3) NOT NULL,
    "revogadaEm" TIMESTAMP(3),

    CONSTRAINT "SessaoAdmin_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TokenRedefinicaoSenha" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "criadoPor" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiraEm" TIMESTAMP(3) NOT NULL,
    "usadoEm" TIMESTAMP(3),

    CONSTRAINT "TokenRedefinicaoSenha_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SequenciaVenda" (
    "empresaId" TEXT NOT NULL,
    "ultimoNumero" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "SequenciaVenda_pkey" PRIMARY KEY ("empresaId")
);

-- CreateTable
CREATE TABLE "LoginThrottle" (
    "id" TEXT NOT NULL,
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "janelaEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LoginThrottle_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Categoria_empresaId_id_key" ON "Categoria"("empresaId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Categoria_empresaId_nome_key" ON "Categoria"("empresaId", "nome");

-- CreateIndex
CREATE INDEX "Produto_ativo_idx" ON "Produto"("ativo");

-- CreateIndex
CREATE INDEX "Produto_categoriaId_idx" ON "Produto"("categoriaId");

-- CreateIndex
CREATE INDEX "Produto_nome_idx" ON "Produto"("nome");

-- CreateIndex
CREATE UNIQUE INDEX "Produto_empresaId_id_key" ON "Produto"("empresaId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Produto_empresaId_codigo_key" ON "Produto"("empresaId", "codigo");

-- CreateIndex
CREATE UNIQUE INDEX "ConfigBalanca_empresaId_key" ON "ConfigBalanca"("empresaId");

-- CreateIndex
CREATE UNIQUE INDEX "ConfigSistema_empresaId_key" ON "ConfigSistema"("empresaId");

-- CreateIndex
CREATE UNIQUE INDEX "CaixaSessao_empresaId_id_key" ON "CaixaSessao"("empresaId", "id");

-- CreateIndex
CREATE INDEX "Venda_createdAt_idx" ON "Venda"("createdAt");

-- CreateIndex
CREATE INDEX "Venda_caixaSessaoId_createdAt_idx" ON "Venda"("caixaSessaoId", "createdAt");

-- CreateIndex
CREATE INDEX "Venda_status_idx" ON "Venda"("status");

-- CreateIndex
CREATE UNIQUE INDEX "Venda_empresaId_id_key" ON "Venda"("empresaId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Venda_empresaId_numero_key" ON "Venda"("empresaId", "numero");

-- CreateIndex
CREATE UNIQUE INDEX "Venda_empresaId_chaveIdempotencia_key" ON "Venda"("empresaId", "chaveIdempotencia");

-- CreateIndex
CREATE INDEX "ItensVenda_vendaId_idx" ON "ItensVenda"("vendaId");

-- CreateIndex
CREATE INDEX "ItensVenda_produtoId_idx" ON "ItensVenda"("produtoId");

-- CreateIndex
CREATE INDEX "ItensVenda_empresaId_idx" ON "ItensVenda"("empresaId");

-- CreateIndex
CREATE INDEX "PagamentoVenda_vendaId_idx" ON "PagamentoVenda"("vendaId");

-- CreateIndex
CREATE INDEX "PagamentoVenda_empresaId_idx" ON "PagamentoVenda"("empresaId");

-- CreateIndex
CREATE INDEX "MovimentacaoCaixa_caixaSessaoId_createdAt_idx" ON "MovimentacaoCaixa"("caixaSessaoId", "createdAt");

-- CreateIndex
CREATE INDEX "MovimentacaoCaixa_empresaId_idx" ON "MovimentacaoCaixa"("empresaId");

-- CreateIndex
CREATE INDEX "MovimentacaoEstoque_produtoId_createdAt_idx" ON "MovimentacaoEstoque"("produtoId", "createdAt");

-- CreateIndex
CREATE INDEX "MovimentacaoEstoque_empresaId_idx" ON "MovimentacaoEstoque"("empresaId");

-- CreateIndex
CREATE UNIQUE INDEX "Empresa_cnpj_key" ON "Empresa"("cnpj");

-- CreateIndex
CREATE INDEX "Empresa_status_idx" ON "Empresa"("status");

-- CreateIndex
CREATE INDEX "Empresa_nome_idx" ON "Empresa"("nome");

-- CreateIndex
CREATE UNIQUE INDEX "Usuario_email_key" ON "Usuario"("email");

-- CreateIndex
CREATE INDEX "Usuario_status_idx" ON "Usuario"("status");

-- CreateIndex
CREATE INDEX "Usuario_roleGlobal_idx" ON "Usuario"("roleGlobal");

-- CreateIndex
CREATE INDEX "UsuarioEmpresa_empresaId_cargo_idx" ON "UsuarioEmpresa"("empresaId", "cargo");

-- CreateIndex
CREATE INDEX "UsuarioEmpresa_usuarioId_idx" ON "UsuarioEmpresa"("usuarioId");

-- CreateIndex
CREATE UNIQUE INDEX "UsuarioEmpresa_usuarioId_empresaId_key" ON "UsuarioEmpresa"("usuarioId", "empresaId");

-- CreateIndex
CREATE UNIQUE INDEX "Plano_nome_key" ON "Plano"("nome");

-- CreateIndex
CREATE INDEX "Plano_ativo_idx" ON "Plano"("ativo");

-- CreateIndex
CREATE INDEX "LicencaEmpresa_empresaId_status_idx" ON "LicencaEmpresa"("empresaId", "status");

-- CreateIndex
CREATE INDEX "LicencaEmpresa_planoId_idx" ON "LicencaEmpresa"("planoId");

-- CreateIndex
CREATE INDEX "LicencaEmpresa_expiraEm_idx" ON "LicencaEmpresa"("expiraEm");

-- CreateIndex
CREATE INDEX "AuditLog_empresaId_createdAt_idx" ON "AuditLog"("empresaId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_usuarioId_createdAt_idx" ON "AuditLog"("usuarioId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_acao_createdAt_idx" ON "AuditLog"("acao", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_createdByRole_createdAt_idx" ON "AuditLog"("createdByRole", "createdAt");

-- CreateIndex
CREATE INDEX "CobrancaLicenca_empresaId_status_idx" ON "CobrancaLicenca"("empresaId", "status");

-- CreateIndex
CREATE INDEX "CobrancaLicenca_planoId_idx" ON "CobrancaLicenca"("planoId");

-- CreateIndex
CREATE UNIQUE INDEX "CobrancaLicenca_provider_providerRef_key" ON "CobrancaLicenca"("provider", "providerRef");

-- CreateIndex
CREATE UNIQUE INDEX "CobrancaLicenca_empresaId_chaveIdempotencia_key" ON "CobrancaLicenca"("empresaId", "chaveIdempotencia");

-- CreateIndex
CREATE INDEX "WebhookEvent_provider_processado_idx" ON "WebhookEvent"("provider", "processado");

-- CreateIndex
CREATE INDEX "WebhookEvent_createdAt_idx" ON "WebhookEvent"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "WebhookEvent_provider_eventId_key" ON "WebhookEvent"("provider", "eventId");

-- CreateIndex
CREATE INDEX "SessaoUsuario_usuarioId_expiraEm_idx" ON "SessaoUsuario"("usuarioId", "expiraEm");

-- CreateIndex
CREATE INDEX "SessaoAdmin_usuarioId_expiraEm_idx" ON "SessaoAdmin"("usuarioId", "expiraEm");

-- CreateIndex
CREATE UNIQUE INDEX "TokenRedefinicaoSenha_tokenHash_key" ON "TokenRedefinicaoSenha"("tokenHash");

-- CreateIndex
CREATE INDEX "TokenRedefinicaoSenha_usuarioId_expiraEm_idx" ON "TokenRedefinicaoSenha"("usuarioId", "expiraEm");

-- AddForeignKey
ALTER TABLE "Categoria" ADD CONSTRAINT "Categoria_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Produto" ADD CONSTRAINT "Produto_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Produto" ADD CONSTRAINT "Produto_empresaId_categoriaId_fkey" FOREIGN KEY ("empresaId", "categoriaId") REFERENCES "Categoria"("empresaId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfigBalanca" ADD CONSTRAINT "ConfigBalanca_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConfigSistema" ADD CONSTRAINT "ConfigSistema_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CaixaSessao" ADD CONSTRAINT "CaixaSessao_operadorId_empresaId_fkey" FOREIGN KEY ("operadorId", "empresaId") REFERENCES "UsuarioEmpresa"("usuarioId", "empresaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CaixaSessao" ADD CONSTRAINT "CaixaSessao_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Venda" ADD CONSTRAINT "Venda_operadorId_empresaId_fkey" FOREIGN KEY ("operadorId", "empresaId") REFERENCES "UsuarioEmpresa"("usuarioId", "empresaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Venda" ADD CONSTRAINT "Venda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Venda" ADD CONSTRAINT "Venda_empresaId_caixaSessaoId_fkey" FOREIGN KEY ("empresaId", "caixaSessaoId") REFERENCES "CaixaSessao"("empresaId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItensVenda" ADD CONSTRAINT "ItensVenda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItensVenda" ADD CONSTRAINT "ItensVenda_empresaId_vendaId_fkey" FOREIGN KEY ("empresaId", "vendaId") REFERENCES "Venda"("empresaId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ItensVenda" ADD CONSTRAINT "ItensVenda_empresaId_produtoId_fkey" FOREIGN KEY ("empresaId", "produtoId") REFERENCES "Produto"("empresaId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PagamentoVenda" ADD CONSTRAINT "PagamentoVenda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PagamentoVenda" ADD CONSTRAINT "PagamentoVenda_empresaId_vendaId_fkey" FOREIGN KEY ("empresaId", "vendaId") REFERENCES "Venda"("empresaId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimentacaoCaixa" ADD CONSTRAINT "MovimentacaoCaixa_operadorId_empresaId_fkey" FOREIGN KEY ("operadorId", "empresaId") REFERENCES "UsuarioEmpresa"("usuarioId", "empresaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimentacaoCaixa" ADD CONSTRAINT "MovimentacaoCaixa_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimentacaoCaixa" ADD CONSTRAINT "MovimentacaoCaixa_empresaId_referenciaVendaId_fkey" FOREIGN KEY ("empresaId", "referenciaVendaId") REFERENCES "Venda"("empresaId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimentacaoCaixa" ADD CONSTRAINT "MovimentacaoCaixa_empresaId_caixaSessaoId_fkey" FOREIGN KEY ("empresaId", "caixaSessaoId") REFERENCES "CaixaSessao"("empresaId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimentacaoEstoque" ADD CONSTRAINT "MovimentacaoEstoque_operadorId_empresaId_fkey" FOREIGN KEY ("operadorId", "empresaId") REFERENCES "UsuarioEmpresa"("usuarioId", "empresaId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimentacaoEstoque" ADD CONSTRAINT "MovimentacaoEstoque_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MovimentacaoEstoque" ADD CONSTRAINT "MovimentacaoEstoque_empresaId_produtoId_fkey" FOREIGN KEY ("empresaId", "produtoId") REFERENCES "Produto"("empresaId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UsuarioEmpresa" ADD CONSTRAINT "UsuarioEmpresa_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UsuarioEmpresa" ADD CONSTRAINT "UsuarioEmpresa_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LicencaEmpresa" ADD CONSTRAINT "LicencaEmpresa_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LicencaEmpresa" ADD CONSTRAINT "LicencaEmpresa_planoId_fkey" FOREIGN KEY ("planoId") REFERENCES "Plano"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CobrancaLicenca" ADD CONSTRAINT "CobrancaLicenca_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CobrancaLicenca" ADD CONSTRAINT "CobrancaLicenca_planoId_fkey" FOREIGN KEY ("planoId") REFERENCES "Plano"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessaoUsuario" ADD CONSTRAINT "SessaoUsuario_usuarioId_empresaId_fkey" FOREIGN KEY ("usuarioId", "empresaId") REFERENCES "UsuarioEmpresa"("usuarioId", "empresaId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SessaoAdmin" ADD CONSTRAINT "SessaoAdmin_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TokenRedefinicaoSenha" ADD CONSTRAINT "TokenRedefinicaoSenha_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SequenciaVenda" ADD CONSTRAINT "SequenciaVenda_empresaId_fkey" FOREIGN KEY ("empresaId") REFERENCES "Empresa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Restrição fora do schema Prisma (idêntica à do SQLite): no máximo um caixa aberto por empresa.
CREATE UNIQUE INDEX "CaixaSessao_empresa_aberta_key" ON "CaixaSessao"("empresaId") WHERE "status" = 'ABERTO';
