-- PDV Comércio — schema operacional v6 para PostgreSQL (incremento sobre a v5).
-- Valores operacionais em centavos inteiros (expandir). As colunas em reais
-- continuam, para permitir voltar à versão anterior; saem na v7.
-- scripts/db/centavos.ts confere a base antes e depois, na mesma transação.

ALTER TABLE "Produto"
  ADD COLUMN "precoCustoCentavos" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "precoVendaCentavos" INTEGER NOT NULL DEFAULT 0;
UPDATE "Produto" SET
  "precoCustoCentavos" = ROUND("precoCusto"::numeric * 100)::integer,
  "precoVendaCentavos" = ROUND("precoVenda"::numeric * 100)::integer;

ALTER TABLE "CaixaSessao"
  ADD COLUMN "valorInicialCentavos" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "saldoFinalEsperadoCentavos" INTEGER,
  ADD COLUMN "saldoFinalInformadoCentavos" INTEGER,
  ADD COLUMN "diferencaCentavos" INTEGER;
UPDATE "CaixaSessao" SET
  "valorInicialCentavos" = ROUND("valorInicial"::numeric * 100)::integer,
  "saldoFinalEsperadoCentavos" = ROUND("saldoFinalEsperado"::numeric * 100)::integer,
  "saldoFinalInformadoCentavos" = ROUND("saldoFinalInformado"::numeric * 100)::integer,
  "diferencaCentavos" = ROUND("diferenca"::numeric * 100)::integer;

ALTER TABLE "Venda"
  ADD COLUMN "totalCentavos" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "valorRecebidoCentavos" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "trocoCentavos" INTEGER NOT NULL DEFAULT 0;
UPDATE "Venda" SET
  "totalCentavos" = ROUND("total"::numeric * 100)::integer,
  "valorRecebidoCentavos" = ROUND("valorRecebido"::numeric * 100)::integer,
  "trocoCentavos" = ROUND("troco"::numeric * 100)::integer;

ALTER TABLE "ItensVenda"
  ADD COLUMN "precoUnitarioCentavos" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "precoCustoSnapshotCentavos" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "subtotalCentavos" INTEGER NOT NULL DEFAULT 0;
UPDATE "ItensVenda" SET
  "precoUnitarioCentavos" = ROUND("precoUnitario"::numeric * 100)::integer,
  "precoCustoSnapshotCentavos" = ROUND("precoCustoSnapshot"::numeric * 100)::integer,
  "subtotalCentavos" = ROUND("subtotal"::numeric * 100)::integer;

ALTER TABLE "PagamentoVenda"
  ADD COLUMN "valorCentavos" INTEGER NOT NULL DEFAULT 0;
UPDATE "PagamentoVenda" SET
  "valorCentavos" = ROUND("valor"::numeric * 100)::integer;

ALTER TABLE "MovimentacaoCaixa"
  ADD COLUMN "valorCentavos" INTEGER NOT NULL DEFAULT 0;
UPDATE "MovimentacaoCaixa" SET
  "valorCentavos" = ROUND("valor"::numeric * 100)::integer;

-- Gatilhos de compatibilidade: os dois formatos nunca divergem.
-- * Quem grava só reais (versão anterior) tem os centavos preenchidos pelo banco.
-- * Quem grava centavos que não conferem com os reais é recusado.

CREATE FUNCTION "Produto_centavos"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."precoCustoCentavos" IS DISTINCT FROM ROUND(NEW."precoCusto"::numeric * 100)::integer THEN
    IF (TG_OP = 'INSERT' AND NEW."precoCustoCentavos" IS DISTINCT FROM 0)
      OR (TG_OP = 'UPDATE' AND (NEW."precoCustoCentavos" IS DISTINCT FROM OLD."precoCustoCentavos" OR NEW."precoCusto" IS NOT DISTINCT FROM OLD."precoCusto")) THEN
      RAISE EXCEPTION 'PDV: centavos divergem dos reais em Produto';
    END IF;
    NEW."precoCustoCentavos" := ROUND(NEW."precoCusto"::numeric * 100)::integer;
  END IF;
  IF NEW."precoVendaCentavos" IS DISTINCT FROM ROUND(NEW."precoVenda"::numeric * 100)::integer THEN
    IF (TG_OP = 'INSERT' AND NEW."precoVendaCentavos" IS DISTINCT FROM 0)
      OR (TG_OP = 'UPDATE' AND (NEW."precoVendaCentavos" IS DISTINCT FROM OLD."precoVendaCentavos" OR NEW."precoVenda" IS NOT DISTINCT FROM OLD."precoVenda")) THEN
      RAISE EXCEPTION 'PDV: centavos divergem dos reais em Produto';
    END IF;
    NEW."precoVendaCentavos" := ROUND(NEW."precoVenda"::numeric * 100)::integer;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Produto_centavos" BEFORE INSERT OR UPDATE OF "precoCusto", "precoCustoCentavos", "precoVenda", "precoVendaCentavos" ON "Produto"
  FOR EACH ROW EXECUTE FUNCTION "Produto_centavos"();

CREATE FUNCTION "CaixaSessao_centavos"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."valorInicialCentavos" IS DISTINCT FROM ROUND(NEW."valorInicial"::numeric * 100)::integer THEN
    IF (TG_OP = 'INSERT' AND NEW."valorInicialCentavos" IS DISTINCT FROM 0)
      OR (TG_OP = 'UPDATE' AND (NEW."valorInicialCentavos" IS DISTINCT FROM OLD."valorInicialCentavos" OR NEW."valorInicial" IS NOT DISTINCT FROM OLD."valorInicial")) THEN
      RAISE EXCEPTION 'PDV: centavos divergem dos reais em CaixaSessao';
    END IF;
    NEW."valorInicialCentavos" := ROUND(NEW."valorInicial"::numeric * 100)::integer;
  END IF;
  IF NEW."saldoFinalEsperadoCentavos" IS DISTINCT FROM ROUND(NEW."saldoFinalEsperado"::numeric * 100)::integer THEN
    IF (TG_OP = 'INSERT' AND NEW."saldoFinalEsperadoCentavos" IS DISTINCT FROM NULL)
      OR (TG_OP = 'UPDATE' AND (NEW."saldoFinalEsperadoCentavos" IS DISTINCT FROM OLD."saldoFinalEsperadoCentavos" OR NEW."saldoFinalEsperado" IS NOT DISTINCT FROM OLD."saldoFinalEsperado")) THEN
      RAISE EXCEPTION 'PDV: centavos divergem dos reais em CaixaSessao';
    END IF;
    NEW."saldoFinalEsperadoCentavos" := ROUND(NEW."saldoFinalEsperado"::numeric * 100)::integer;
  END IF;
  IF NEW."saldoFinalInformadoCentavos" IS DISTINCT FROM ROUND(NEW."saldoFinalInformado"::numeric * 100)::integer THEN
    IF (TG_OP = 'INSERT' AND NEW."saldoFinalInformadoCentavos" IS DISTINCT FROM NULL)
      OR (TG_OP = 'UPDATE' AND (NEW."saldoFinalInformadoCentavos" IS DISTINCT FROM OLD."saldoFinalInformadoCentavos" OR NEW."saldoFinalInformado" IS NOT DISTINCT FROM OLD."saldoFinalInformado")) THEN
      RAISE EXCEPTION 'PDV: centavos divergem dos reais em CaixaSessao';
    END IF;
    NEW."saldoFinalInformadoCentavos" := ROUND(NEW."saldoFinalInformado"::numeric * 100)::integer;
  END IF;
  IF NEW."diferencaCentavos" IS DISTINCT FROM ROUND(NEW."diferenca"::numeric * 100)::integer THEN
    IF (TG_OP = 'INSERT' AND NEW."diferencaCentavos" IS DISTINCT FROM NULL)
      OR (TG_OP = 'UPDATE' AND (NEW."diferencaCentavos" IS DISTINCT FROM OLD."diferencaCentavos" OR NEW."diferenca" IS NOT DISTINCT FROM OLD."diferenca")) THEN
      RAISE EXCEPTION 'PDV: centavos divergem dos reais em CaixaSessao';
    END IF;
    NEW."diferencaCentavos" := ROUND(NEW."diferenca"::numeric * 100)::integer;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "CaixaSessao_centavos" BEFORE INSERT OR UPDATE OF "valorInicial", "valorInicialCentavos", "saldoFinalEsperado", "saldoFinalEsperadoCentavos", "saldoFinalInformado", "saldoFinalInformadoCentavos", "diferenca", "diferencaCentavos" ON "CaixaSessao"
  FOR EACH ROW EXECUTE FUNCTION "CaixaSessao_centavos"();

CREATE FUNCTION "Venda_centavos"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."totalCentavos" IS DISTINCT FROM ROUND(NEW."total"::numeric * 100)::integer THEN
    IF (TG_OP = 'INSERT' AND NEW."totalCentavos" IS DISTINCT FROM 0)
      OR (TG_OP = 'UPDATE' AND (NEW."totalCentavos" IS DISTINCT FROM OLD."totalCentavos" OR NEW."total" IS NOT DISTINCT FROM OLD."total")) THEN
      RAISE EXCEPTION 'PDV: centavos divergem dos reais em Venda';
    END IF;
    NEW."totalCentavos" := ROUND(NEW."total"::numeric * 100)::integer;
  END IF;
  IF NEW."valorRecebidoCentavos" IS DISTINCT FROM ROUND(NEW."valorRecebido"::numeric * 100)::integer THEN
    IF (TG_OP = 'INSERT' AND NEW."valorRecebidoCentavos" IS DISTINCT FROM 0)
      OR (TG_OP = 'UPDATE' AND (NEW."valorRecebidoCentavos" IS DISTINCT FROM OLD."valorRecebidoCentavos" OR NEW."valorRecebido" IS NOT DISTINCT FROM OLD."valorRecebido")) THEN
      RAISE EXCEPTION 'PDV: centavos divergem dos reais em Venda';
    END IF;
    NEW."valorRecebidoCentavos" := ROUND(NEW."valorRecebido"::numeric * 100)::integer;
  END IF;
  IF NEW."trocoCentavos" IS DISTINCT FROM ROUND(NEW."troco"::numeric * 100)::integer THEN
    IF (TG_OP = 'INSERT' AND NEW."trocoCentavos" IS DISTINCT FROM 0)
      OR (TG_OP = 'UPDATE' AND (NEW."trocoCentavos" IS DISTINCT FROM OLD."trocoCentavos" OR NEW."troco" IS NOT DISTINCT FROM OLD."troco")) THEN
      RAISE EXCEPTION 'PDV: centavos divergem dos reais em Venda';
    END IF;
    NEW."trocoCentavos" := ROUND(NEW."troco"::numeric * 100)::integer;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "Venda_centavos" BEFORE INSERT OR UPDATE OF "total", "totalCentavos", "valorRecebido", "valorRecebidoCentavos", "troco", "trocoCentavos" ON "Venda"
  FOR EACH ROW EXECUTE FUNCTION "Venda_centavos"();

CREATE FUNCTION "ItensVenda_centavos"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."precoUnitarioCentavos" IS DISTINCT FROM ROUND(NEW."precoUnitario"::numeric * 100)::integer THEN
    IF (TG_OP = 'INSERT' AND NEW."precoUnitarioCentavos" IS DISTINCT FROM 0)
      OR (TG_OP = 'UPDATE' AND (NEW."precoUnitarioCentavos" IS DISTINCT FROM OLD."precoUnitarioCentavos" OR NEW."precoUnitario" IS NOT DISTINCT FROM OLD."precoUnitario")) THEN
      RAISE EXCEPTION 'PDV: centavos divergem dos reais em ItensVenda';
    END IF;
    NEW."precoUnitarioCentavos" := ROUND(NEW."precoUnitario"::numeric * 100)::integer;
  END IF;
  IF NEW."precoCustoSnapshotCentavos" IS DISTINCT FROM ROUND(NEW."precoCustoSnapshot"::numeric * 100)::integer THEN
    IF (TG_OP = 'INSERT' AND NEW."precoCustoSnapshotCentavos" IS DISTINCT FROM 0)
      OR (TG_OP = 'UPDATE' AND (NEW."precoCustoSnapshotCentavos" IS DISTINCT FROM OLD."precoCustoSnapshotCentavos" OR NEW."precoCustoSnapshot" IS NOT DISTINCT FROM OLD."precoCustoSnapshot")) THEN
      RAISE EXCEPTION 'PDV: centavos divergem dos reais em ItensVenda';
    END IF;
    NEW."precoCustoSnapshotCentavos" := ROUND(NEW."precoCustoSnapshot"::numeric * 100)::integer;
  END IF;
  IF NEW."subtotalCentavos" IS DISTINCT FROM ROUND(NEW."subtotal"::numeric * 100)::integer THEN
    IF (TG_OP = 'INSERT' AND NEW."subtotalCentavos" IS DISTINCT FROM 0)
      OR (TG_OP = 'UPDATE' AND (NEW."subtotalCentavos" IS DISTINCT FROM OLD."subtotalCentavos" OR NEW."subtotal" IS NOT DISTINCT FROM OLD."subtotal")) THEN
      RAISE EXCEPTION 'PDV: centavos divergem dos reais em ItensVenda';
    END IF;
    NEW."subtotalCentavos" := ROUND(NEW."subtotal"::numeric * 100)::integer;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "ItensVenda_centavos" BEFORE INSERT OR UPDATE OF "precoUnitario", "precoUnitarioCentavos", "precoCustoSnapshot", "precoCustoSnapshotCentavos", "subtotal", "subtotalCentavos" ON "ItensVenda"
  FOR EACH ROW EXECUTE FUNCTION "ItensVenda_centavos"();

CREATE FUNCTION "PagamentoVenda_centavos"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."valorCentavos" IS DISTINCT FROM ROUND(NEW."valor"::numeric * 100)::integer THEN
    IF (TG_OP = 'INSERT' AND NEW."valorCentavos" IS DISTINCT FROM 0)
      OR (TG_OP = 'UPDATE' AND (NEW."valorCentavos" IS DISTINCT FROM OLD."valorCentavos" OR NEW."valor" IS NOT DISTINCT FROM OLD."valor")) THEN
      RAISE EXCEPTION 'PDV: centavos divergem dos reais em PagamentoVenda';
    END IF;
    NEW."valorCentavos" := ROUND(NEW."valor"::numeric * 100)::integer;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "PagamentoVenda_centavos" BEFORE INSERT OR UPDATE OF "valor", "valorCentavos" ON "PagamentoVenda"
  FOR EACH ROW EXECUTE FUNCTION "PagamentoVenda_centavos"();

CREATE FUNCTION "MovimentacaoCaixa_centavos"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."valorCentavos" IS DISTINCT FROM ROUND(NEW."valor"::numeric * 100)::integer THEN
    IF (TG_OP = 'INSERT' AND NEW."valorCentavos" IS DISTINCT FROM 0)
      OR (TG_OP = 'UPDATE' AND (NEW."valorCentavos" IS DISTINCT FROM OLD."valorCentavos" OR NEW."valor" IS NOT DISTINCT FROM OLD."valor")) THEN
      RAISE EXCEPTION 'PDV: centavos divergem dos reais em MovimentacaoCaixa';
    END IF;
    NEW."valorCentavos" := ROUND(NEW."valor"::numeric * 100)::integer;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "MovimentacaoCaixa_centavos" BEFORE INSERT OR UPDATE OF "valor", "valorCentavos" ON "MovimentacaoCaixa"
  FOR EACH ROW EXECUTE FUNCTION "MovimentacaoCaixa_centavos"();
