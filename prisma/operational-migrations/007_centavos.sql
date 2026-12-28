-- v6 (expandir): valores operacionais em centavos inteiros.
-- As colunas em reais continuam, para permitir voltar à versão anterior; saem na v7.
-- scripts/db/centavos.ts confere a base antes e depois, na mesma transação.
-- A conversão usa o valor gravado; nada é recalculado a partir de preço x quantidade.

ALTER TABLE "Produto" ADD COLUMN "precoCustoCentavos" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Produto" ADD COLUMN "precoVendaCentavos" INTEGER NOT NULL DEFAULT 0;
UPDATE "Produto" SET
  "precoCustoCentavos" = CAST(ROUND(ROUND("precoCusto" * 100, 4)) AS INTEGER),
  "precoVendaCentavos" = CAST(ROUND(ROUND("precoVenda" * 100, 4)) AS INTEGER);

ALTER TABLE "CaixaSessao" ADD COLUMN "valorInicialCentavos" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "CaixaSessao" ADD COLUMN "saldoFinalEsperadoCentavos" INTEGER;
ALTER TABLE "CaixaSessao" ADD COLUMN "saldoFinalInformadoCentavos" INTEGER;
ALTER TABLE "CaixaSessao" ADD COLUMN "diferencaCentavos" INTEGER;
UPDATE "CaixaSessao" SET
  "valorInicialCentavos" = CAST(ROUND(ROUND("valorInicial" * 100, 4)) AS INTEGER),
  "saldoFinalEsperadoCentavos" = CAST(ROUND(ROUND("saldoFinalEsperado" * 100, 4)) AS INTEGER),
  "saldoFinalInformadoCentavos" = CAST(ROUND(ROUND("saldoFinalInformado" * 100, 4)) AS INTEGER),
  "diferencaCentavos" = CAST(ROUND(ROUND("diferenca" * 100, 4)) AS INTEGER);

ALTER TABLE "Venda" ADD COLUMN "totalCentavos" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Venda" ADD COLUMN "valorRecebidoCentavos" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Venda" ADD COLUMN "trocoCentavos" INTEGER NOT NULL DEFAULT 0;
UPDATE "Venda" SET
  "totalCentavos" = CAST(ROUND(ROUND("total" * 100, 4)) AS INTEGER),
  "valorRecebidoCentavos" = CAST(ROUND(ROUND("valorRecebido" * 100, 4)) AS INTEGER),
  "trocoCentavos" = CAST(ROUND(ROUND("troco" * 100, 4)) AS INTEGER);

ALTER TABLE "ItensVenda" ADD COLUMN "precoUnitarioCentavos" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ItensVenda" ADD COLUMN "precoCustoSnapshotCentavos" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ItensVenda" ADD COLUMN "subtotalCentavos" INTEGER NOT NULL DEFAULT 0;
UPDATE "ItensVenda" SET
  "precoUnitarioCentavos" = CAST(ROUND(ROUND("precoUnitario" * 100, 4)) AS INTEGER),
  "precoCustoSnapshotCentavos" = CAST(ROUND(ROUND("precoCustoSnapshot" * 100, 4)) AS INTEGER),
  "subtotalCentavos" = CAST(ROUND(ROUND("subtotal" * 100, 4)) AS INTEGER);

ALTER TABLE "PagamentoVenda" ADD COLUMN "valorCentavos" INTEGER NOT NULL DEFAULT 0;
UPDATE "PagamentoVenda" SET
  "valorCentavos" = CAST(ROUND(ROUND("valor" * 100, 4)) AS INTEGER);

ALTER TABLE "MovimentacaoCaixa" ADD COLUMN "valorCentavos" INTEGER NOT NULL DEFAULT 0;
UPDATE "MovimentacaoCaixa" SET
  "valorCentavos" = CAST(ROUND(ROUND("valor" * 100, 4)) AS INTEGER);

-- Gatilhos de compatibilidade: os dois formatos nunca divergem.
-- * Quem grava só reais (versão anterior) tem os centavos preenchidos pelo banco.
-- * Quem grava centavos que não conferem com os reais é recusado.

CREATE TRIGGER "Produto_centavos_insert" AFTER INSERT ON "Produto"
WHEN NEW."precoCustoCentavos" IS NOT CAST(ROUND(ROUND(NEW."precoCusto" * 100, 4)) AS INTEGER)
  OR NEW."precoVendaCentavos" IS NOT CAST(ROUND(ROUND(NEW."precoVenda" * 100, 4)) AS INTEGER)
BEGIN
  SELECT RAISE(ABORT, 'PDV: centavos divergem dos reais em Produto')
  WHERE (NEW."precoCustoCentavos" IS NOT 0 AND NEW."precoCustoCentavos" IS NOT CAST(ROUND(ROUND(NEW."precoCusto" * 100, 4)) AS INTEGER))
    OR (NEW."precoVendaCentavos" IS NOT 0 AND NEW."precoVendaCentavos" IS NOT CAST(ROUND(ROUND(NEW."precoVenda" * 100, 4)) AS INTEGER));
  UPDATE "Produto" SET
    "precoCustoCentavos" = CAST(ROUND(ROUND(NEW."precoCusto" * 100, 4)) AS INTEGER),
    "precoVendaCentavos" = CAST(ROUND(ROUND(NEW."precoVenda" * 100, 4)) AS INTEGER)
  WHERE "id" = NEW."id";
END;

CREATE TRIGGER "Produto_centavos_update" AFTER UPDATE OF "precoCusto", "precoCustoCentavos", "precoVenda", "precoVendaCentavos" ON "Produto"
WHEN NEW."precoCustoCentavos" IS NOT CAST(ROUND(ROUND(NEW."precoCusto" * 100, 4)) AS INTEGER)
  OR NEW."precoVendaCentavos" IS NOT CAST(ROUND(ROUND(NEW."precoVenda" * 100, 4)) AS INTEGER)
BEGIN
  SELECT RAISE(ABORT, 'PDV: centavos divergem dos reais em Produto')
  WHERE (NEW."precoCustoCentavos" IS NOT CAST(ROUND(ROUND(NEW."precoCusto" * 100, 4)) AS INTEGER) AND (NEW."precoCustoCentavos" IS NOT OLD."precoCustoCentavos" OR NEW."precoCusto" IS OLD."precoCusto"))
    OR (NEW."precoVendaCentavos" IS NOT CAST(ROUND(ROUND(NEW."precoVenda" * 100, 4)) AS INTEGER) AND (NEW."precoVendaCentavos" IS NOT OLD."precoVendaCentavos" OR NEW."precoVenda" IS OLD."precoVenda"));
  UPDATE "Produto" SET
    "precoCustoCentavos" = CAST(ROUND(ROUND(NEW."precoCusto" * 100, 4)) AS INTEGER),
    "precoVendaCentavos" = CAST(ROUND(ROUND(NEW."precoVenda" * 100, 4)) AS INTEGER)
  WHERE "id" = NEW."id";
END;

CREATE TRIGGER "CaixaSessao_centavos_insert" AFTER INSERT ON "CaixaSessao"
WHEN NEW."valorInicialCentavos" IS NOT CAST(ROUND(ROUND(NEW."valorInicial" * 100, 4)) AS INTEGER)
  OR NEW."saldoFinalEsperadoCentavos" IS NOT CAST(ROUND(ROUND(NEW."saldoFinalEsperado" * 100, 4)) AS INTEGER)
  OR NEW."saldoFinalInformadoCentavos" IS NOT CAST(ROUND(ROUND(NEW."saldoFinalInformado" * 100, 4)) AS INTEGER)
  OR NEW."diferencaCentavos" IS NOT CAST(ROUND(ROUND(NEW."diferenca" * 100, 4)) AS INTEGER)
BEGIN
  SELECT RAISE(ABORT, 'PDV: centavos divergem dos reais em CaixaSessao')
  WHERE (NEW."valorInicialCentavos" IS NOT 0 AND NEW."valorInicialCentavos" IS NOT CAST(ROUND(ROUND(NEW."valorInicial" * 100, 4)) AS INTEGER))
    OR (NEW."saldoFinalEsperadoCentavos" IS NOT NULL AND NEW."saldoFinalEsperadoCentavos" IS NOT CAST(ROUND(ROUND(NEW."saldoFinalEsperado" * 100, 4)) AS INTEGER))
    OR (NEW."saldoFinalInformadoCentavos" IS NOT NULL AND NEW."saldoFinalInformadoCentavos" IS NOT CAST(ROUND(ROUND(NEW."saldoFinalInformado" * 100, 4)) AS INTEGER))
    OR (NEW."diferencaCentavos" IS NOT NULL AND NEW."diferencaCentavos" IS NOT CAST(ROUND(ROUND(NEW."diferenca" * 100, 4)) AS INTEGER));
  UPDATE "CaixaSessao" SET
    "valorInicialCentavos" = CAST(ROUND(ROUND(NEW."valorInicial" * 100, 4)) AS INTEGER),
    "saldoFinalEsperadoCentavos" = CAST(ROUND(ROUND(NEW."saldoFinalEsperado" * 100, 4)) AS INTEGER),
    "saldoFinalInformadoCentavos" = CAST(ROUND(ROUND(NEW."saldoFinalInformado" * 100, 4)) AS INTEGER),
    "diferencaCentavos" = CAST(ROUND(ROUND(NEW."diferenca" * 100, 4)) AS INTEGER)
  WHERE "id" = NEW."id";
END;

CREATE TRIGGER "CaixaSessao_centavos_update" AFTER UPDATE OF "valorInicial", "valorInicialCentavos", "saldoFinalEsperado", "saldoFinalEsperadoCentavos", "saldoFinalInformado", "saldoFinalInformadoCentavos", "diferenca", "diferencaCentavos" ON "CaixaSessao"
WHEN NEW."valorInicialCentavos" IS NOT CAST(ROUND(ROUND(NEW."valorInicial" * 100, 4)) AS INTEGER)
  OR NEW."saldoFinalEsperadoCentavos" IS NOT CAST(ROUND(ROUND(NEW."saldoFinalEsperado" * 100, 4)) AS INTEGER)
  OR NEW."saldoFinalInformadoCentavos" IS NOT CAST(ROUND(ROUND(NEW."saldoFinalInformado" * 100, 4)) AS INTEGER)
  OR NEW."diferencaCentavos" IS NOT CAST(ROUND(ROUND(NEW."diferenca" * 100, 4)) AS INTEGER)
BEGIN
  SELECT RAISE(ABORT, 'PDV: centavos divergem dos reais em CaixaSessao')
  WHERE (NEW."valorInicialCentavos" IS NOT CAST(ROUND(ROUND(NEW."valorInicial" * 100, 4)) AS INTEGER) AND (NEW."valorInicialCentavos" IS NOT OLD."valorInicialCentavos" OR NEW."valorInicial" IS OLD."valorInicial"))
    OR (NEW."saldoFinalEsperadoCentavos" IS NOT CAST(ROUND(ROUND(NEW."saldoFinalEsperado" * 100, 4)) AS INTEGER) AND (NEW."saldoFinalEsperadoCentavos" IS NOT OLD."saldoFinalEsperadoCentavos" OR NEW."saldoFinalEsperado" IS OLD."saldoFinalEsperado"))
    OR (NEW."saldoFinalInformadoCentavos" IS NOT CAST(ROUND(ROUND(NEW."saldoFinalInformado" * 100, 4)) AS INTEGER) AND (NEW."saldoFinalInformadoCentavos" IS NOT OLD."saldoFinalInformadoCentavos" OR NEW."saldoFinalInformado" IS OLD."saldoFinalInformado"))
    OR (NEW."diferencaCentavos" IS NOT CAST(ROUND(ROUND(NEW."diferenca" * 100, 4)) AS INTEGER) AND (NEW."diferencaCentavos" IS NOT OLD."diferencaCentavos" OR NEW."diferenca" IS OLD."diferenca"));
  UPDATE "CaixaSessao" SET
    "valorInicialCentavos" = CAST(ROUND(ROUND(NEW."valorInicial" * 100, 4)) AS INTEGER),
    "saldoFinalEsperadoCentavos" = CAST(ROUND(ROUND(NEW."saldoFinalEsperado" * 100, 4)) AS INTEGER),
    "saldoFinalInformadoCentavos" = CAST(ROUND(ROUND(NEW."saldoFinalInformado" * 100, 4)) AS INTEGER),
    "diferencaCentavos" = CAST(ROUND(ROUND(NEW."diferenca" * 100, 4)) AS INTEGER)
  WHERE "id" = NEW."id";
END;

CREATE TRIGGER "Venda_centavos_insert" AFTER INSERT ON "Venda"
WHEN NEW."totalCentavos" IS NOT CAST(ROUND(ROUND(NEW."total" * 100, 4)) AS INTEGER)
  OR NEW."valorRecebidoCentavos" IS NOT CAST(ROUND(ROUND(NEW."valorRecebido" * 100, 4)) AS INTEGER)
  OR NEW."trocoCentavos" IS NOT CAST(ROUND(ROUND(NEW."troco" * 100, 4)) AS INTEGER)
BEGIN
  SELECT RAISE(ABORT, 'PDV: centavos divergem dos reais em Venda')
  WHERE (NEW."totalCentavos" IS NOT 0 AND NEW."totalCentavos" IS NOT CAST(ROUND(ROUND(NEW."total" * 100, 4)) AS INTEGER))
    OR (NEW."valorRecebidoCentavos" IS NOT 0 AND NEW."valorRecebidoCentavos" IS NOT CAST(ROUND(ROUND(NEW."valorRecebido" * 100, 4)) AS INTEGER))
    OR (NEW."trocoCentavos" IS NOT 0 AND NEW."trocoCentavos" IS NOT CAST(ROUND(ROUND(NEW."troco" * 100, 4)) AS INTEGER));
  UPDATE "Venda" SET
    "totalCentavos" = CAST(ROUND(ROUND(NEW."total" * 100, 4)) AS INTEGER),
    "valorRecebidoCentavos" = CAST(ROUND(ROUND(NEW."valorRecebido" * 100, 4)) AS INTEGER),
    "trocoCentavos" = CAST(ROUND(ROUND(NEW."troco" * 100, 4)) AS INTEGER)
  WHERE "id" = NEW."id";
END;

CREATE TRIGGER "Venda_centavos_update" AFTER UPDATE OF "total", "totalCentavos", "valorRecebido", "valorRecebidoCentavos", "troco", "trocoCentavos" ON "Venda"
WHEN NEW."totalCentavos" IS NOT CAST(ROUND(ROUND(NEW."total" * 100, 4)) AS INTEGER)
  OR NEW."valorRecebidoCentavos" IS NOT CAST(ROUND(ROUND(NEW."valorRecebido" * 100, 4)) AS INTEGER)
  OR NEW."trocoCentavos" IS NOT CAST(ROUND(ROUND(NEW."troco" * 100, 4)) AS INTEGER)
BEGIN
  SELECT RAISE(ABORT, 'PDV: centavos divergem dos reais em Venda')
  WHERE (NEW."totalCentavos" IS NOT CAST(ROUND(ROUND(NEW."total" * 100, 4)) AS INTEGER) AND (NEW."totalCentavos" IS NOT OLD."totalCentavos" OR NEW."total" IS OLD."total"))
    OR (NEW."valorRecebidoCentavos" IS NOT CAST(ROUND(ROUND(NEW."valorRecebido" * 100, 4)) AS INTEGER) AND (NEW."valorRecebidoCentavos" IS NOT OLD."valorRecebidoCentavos" OR NEW."valorRecebido" IS OLD."valorRecebido"))
    OR (NEW."trocoCentavos" IS NOT CAST(ROUND(ROUND(NEW."troco" * 100, 4)) AS INTEGER) AND (NEW."trocoCentavos" IS NOT OLD."trocoCentavos" OR NEW."troco" IS OLD."troco"));
  UPDATE "Venda" SET
    "totalCentavos" = CAST(ROUND(ROUND(NEW."total" * 100, 4)) AS INTEGER),
    "valorRecebidoCentavos" = CAST(ROUND(ROUND(NEW."valorRecebido" * 100, 4)) AS INTEGER),
    "trocoCentavos" = CAST(ROUND(ROUND(NEW."troco" * 100, 4)) AS INTEGER)
  WHERE "id" = NEW."id";
END;

CREATE TRIGGER "ItensVenda_centavos_insert" AFTER INSERT ON "ItensVenda"
WHEN NEW."precoUnitarioCentavos" IS NOT CAST(ROUND(ROUND(NEW."precoUnitario" * 100, 4)) AS INTEGER)
  OR NEW."precoCustoSnapshotCentavos" IS NOT CAST(ROUND(ROUND(NEW."precoCustoSnapshot" * 100, 4)) AS INTEGER)
  OR NEW."subtotalCentavos" IS NOT CAST(ROUND(ROUND(NEW."subtotal" * 100, 4)) AS INTEGER)
BEGIN
  SELECT RAISE(ABORT, 'PDV: centavos divergem dos reais em ItensVenda')
  WHERE (NEW."precoUnitarioCentavos" IS NOT 0 AND NEW."precoUnitarioCentavos" IS NOT CAST(ROUND(ROUND(NEW."precoUnitario" * 100, 4)) AS INTEGER))
    OR (NEW."precoCustoSnapshotCentavos" IS NOT 0 AND NEW."precoCustoSnapshotCentavos" IS NOT CAST(ROUND(ROUND(NEW."precoCustoSnapshot" * 100, 4)) AS INTEGER))
    OR (NEW."subtotalCentavos" IS NOT 0 AND NEW."subtotalCentavos" IS NOT CAST(ROUND(ROUND(NEW."subtotal" * 100, 4)) AS INTEGER));
  UPDATE "ItensVenda" SET
    "precoUnitarioCentavos" = CAST(ROUND(ROUND(NEW."precoUnitario" * 100, 4)) AS INTEGER),
    "precoCustoSnapshotCentavos" = CAST(ROUND(ROUND(NEW."precoCustoSnapshot" * 100, 4)) AS INTEGER),
    "subtotalCentavos" = CAST(ROUND(ROUND(NEW."subtotal" * 100, 4)) AS INTEGER)
  WHERE "id" = NEW."id";
END;

CREATE TRIGGER "ItensVenda_centavos_update" AFTER UPDATE OF "precoUnitario", "precoUnitarioCentavos", "precoCustoSnapshot", "precoCustoSnapshotCentavos", "subtotal", "subtotalCentavos" ON "ItensVenda"
WHEN NEW."precoUnitarioCentavos" IS NOT CAST(ROUND(ROUND(NEW."precoUnitario" * 100, 4)) AS INTEGER)
  OR NEW."precoCustoSnapshotCentavos" IS NOT CAST(ROUND(ROUND(NEW."precoCustoSnapshot" * 100, 4)) AS INTEGER)
  OR NEW."subtotalCentavos" IS NOT CAST(ROUND(ROUND(NEW."subtotal" * 100, 4)) AS INTEGER)
BEGIN
  SELECT RAISE(ABORT, 'PDV: centavos divergem dos reais em ItensVenda')
  WHERE (NEW."precoUnitarioCentavos" IS NOT CAST(ROUND(ROUND(NEW."precoUnitario" * 100, 4)) AS INTEGER) AND (NEW."precoUnitarioCentavos" IS NOT OLD."precoUnitarioCentavos" OR NEW."precoUnitario" IS OLD."precoUnitario"))
    OR (NEW."precoCustoSnapshotCentavos" IS NOT CAST(ROUND(ROUND(NEW."precoCustoSnapshot" * 100, 4)) AS INTEGER) AND (NEW."precoCustoSnapshotCentavos" IS NOT OLD."precoCustoSnapshotCentavos" OR NEW."precoCustoSnapshot" IS OLD."precoCustoSnapshot"))
    OR (NEW."subtotalCentavos" IS NOT CAST(ROUND(ROUND(NEW."subtotal" * 100, 4)) AS INTEGER) AND (NEW."subtotalCentavos" IS NOT OLD."subtotalCentavos" OR NEW."subtotal" IS OLD."subtotal"));
  UPDATE "ItensVenda" SET
    "precoUnitarioCentavos" = CAST(ROUND(ROUND(NEW."precoUnitario" * 100, 4)) AS INTEGER),
    "precoCustoSnapshotCentavos" = CAST(ROUND(ROUND(NEW."precoCustoSnapshot" * 100, 4)) AS INTEGER),
    "subtotalCentavos" = CAST(ROUND(ROUND(NEW."subtotal" * 100, 4)) AS INTEGER)
  WHERE "id" = NEW."id";
END;

CREATE TRIGGER "PagamentoVenda_centavos_insert" AFTER INSERT ON "PagamentoVenda"
WHEN NEW."valorCentavos" IS NOT CAST(ROUND(ROUND(NEW."valor" * 100, 4)) AS INTEGER)
BEGIN
  SELECT RAISE(ABORT, 'PDV: centavos divergem dos reais em PagamentoVenda')
  WHERE (NEW."valorCentavos" IS NOT 0 AND NEW."valorCentavos" IS NOT CAST(ROUND(ROUND(NEW."valor" * 100, 4)) AS INTEGER));
  UPDATE "PagamentoVenda" SET
    "valorCentavos" = CAST(ROUND(ROUND(NEW."valor" * 100, 4)) AS INTEGER)
  WHERE "id" = NEW."id";
END;

CREATE TRIGGER "PagamentoVenda_centavos_update" AFTER UPDATE OF "valor", "valorCentavos" ON "PagamentoVenda"
WHEN NEW."valorCentavos" IS NOT CAST(ROUND(ROUND(NEW."valor" * 100, 4)) AS INTEGER)
BEGIN
  SELECT RAISE(ABORT, 'PDV: centavos divergem dos reais em PagamentoVenda')
  WHERE (NEW."valorCentavos" IS NOT CAST(ROUND(ROUND(NEW."valor" * 100, 4)) AS INTEGER) AND (NEW."valorCentavos" IS NOT OLD."valorCentavos" OR NEW."valor" IS OLD."valor"));
  UPDATE "PagamentoVenda" SET
    "valorCentavos" = CAST(ROUND(ROUND(NEW."valor" * 100, 4)) AS INTEGER)
  WHERE "id" = NEW."id";
END;

CREATE TRIGGER "MovimentacaoCaixa_centavos_insert" AFTER INSERT ON "MovimentacaoCaixa"
WHEN NEW."valorCentavos" IS NOT CAST(ROUND(ROUND(NEW."valor" * 100, 4)) AS INTEGER)
BEGIN
  SELECT RAISE(ABORT, 'PDV: centavos divergem dos reais em MovimentacaoCaixa')
  WHERE (NEW."valorCentavos" IS NOT 0 AND NEW."valorCentavos" IS NOT CAST(ROUND(ROUND(NEW."valor" * 100, 4)) AS INTEGER));
  UPDATE "MovimentacaoCaixa" SET
    "valorCentavos" = CAST(ROUND(ROUND(NEW."valor" * 100, 4)) AS INTEGER)
  WHERE "id" = NEW."id";
END;

CREATE TRIGGER "MovimentacaoCaixa_centavos_update" AFTER UPDATE OF "valor", "valorCentavos" ON "MovimentacaoCaixa"
WHEN NEW."valorCentavos" IS NOT CAST(ROUND(ROUND(NEW."valor" * 100, 4)) AS INTEGER)
BEGIN
  SELECT RAISE(ABORT, 'PDV: centavos divergem dos reais em MovimentacaoCaixa')
  WHERE (NEW."valorCentavos" IS NOT CAST(ROUND(ROUND(NEW."valor" * 100, 4)) AS INTEGER) AND (NEW."valorCentavos" IS NOT OLD."valorCentavos" OR NEW."valor" IS OLD."valor"));
  UPDATE "MovimentacaoCaixa" SET
    "valorCentavos" = CAST(ROUND(ROUND(NEW."valor" * 100, 4)) AS INTEGER)
  WHERE "id" = NEW."id";
END;
