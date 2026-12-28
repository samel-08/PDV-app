import { createHash } from "node:crypto";
import {
  gravarCentavos,
  LIMITE_CENTAVOS,
  normalizarQuantidade,
  reais,
  subtotalCentavos,
} from "@/lib/dinheiro";
import { movimentarSaldo, travarProduto } from "@/lib/estoque-service";
import { calcularPagamentos } from "@/lib/pagamentos";
import { prisma } from "@/lib/db";
import { transacaoOperacional } from "@/lib/transacao";
import { empresaId, tenantContext, AccessError } from "@/lib/tenant-context";
import type { FormaPagamento } from "@/lib/validators";
import { getCaixaAberto, travarCaixaAberto } from "@/lib/caixa-service";
export type ItemInput = { produtoId: string; quantidade: number };
export type PagamentoInput = { formaPagamento: FormaPagamento; valorCentavos: number };
export async function getConfigSistema() {
  return prisma.configSistema.findUniqueOrThrow({
    where: { empresaId: empresaId() },
  });
}
export async function finalizarVenda(input: {
  itens: ItemInput[];
  pagamentos: PagamentoInput[];
  chaveIdempotencia: string;
}) {
  const { itens, pagamentos, chaveIdempotencia } = input;
  if (!itens.length || !pagamentos.length)
    throw new AccessError("Informe itens e pagamentos.", 400);
  const requisicaoHash = createHash("sha256")
    .update(
      // Formato publicado antes da v6 (valor em reais): uma repetição que
      // atravessa a atualização continua reconhecida.
      JSON.stringify({
        itens,
        pagamentos: pagamentos.map((p) => ({
          formaPagamento: p.formaPagamento,
          valor: reais(p.valorCentavos),
        })),
      }),
    )
    .digest("hex");
  return transacaoOperacional(
    async (tx) => {
      const repetida = async () => {
        const anterior = await tx.venda.findUnique({
          where: {
            empresaId_chaveIdempotencia: {
              empresaId: empresaId(),
              chaveIdempotencia,
            },
          },
        });
        if (anterior && anterior.requisicaoHash !== requisicaoHash)
          throw new AccessError(
            "Esta finalização já foi usada com outros dados.",
            409,
          );
        return anterior;
      };
      const old = await repetida();
      if (old) return old;
      const caixa = await tx.caixaSessao.findFirst({
        where: { status: "ABERTO" },
      });
      if (!caixa)
        throw new AccessError(
          "Não há caixa aberto. Abra o caixa antes de vender.",
          400,
        );
      await travarCaixaAberto(tx, caixa.id);
      // O mesmo envio em paralelo espera a trava e encontra aqui a venda pronta.
      const simultanea = await repetida();
      if (simultanea) return simultanea;
      const config = await tx.configSistema.findUniqueOrThrow({
        where: { empresaId: empresaId() },
      });
      const ids = [...new Set(itens.map((item) => item.produtoId))];
      // Em ordem fixa: duas vendas com os mesmos produtos não se travam mutuamente.
      for (const id of [...ids].sort()) await travarProduto(tx, id);
      const produtos = await tx.produto.findMany({
        where: { id: { in: ids }, ativo: true },
      });
      if (produtos.length !== ids.length)
        throw new AccessError("Produto não encontrado ou indisponível.", 404);
      const products = new Map(produtos.map((p) => [p.id, p]));
      let totalCentavos = 0;
      const quantities = new Map<string, number>();
      const linhas = itens.map((item) => {
        const product = products.get(item.produtoId)!;
        const quantidade = normalizarQuantidade(item.quantidade);
        const subtotal = subtotalCentavos(product.precoVendaCentavos, quantidade);
        totalCentavos += subtotal;
        quantities.set(
          product.id,
          normalizarQuantidade((quantities.get(product.id) ?? 0) + quantidade),
        );
        return {
          produtoId: product.id,
          quantidade,
          precoUnitario: product.precoVendaCentavos,
          precoCustoSnapshot: product.precoCustoCentavos,
          subtotal,
        };
      });
      const {
        pagoCentavos,
        dinheiroCentavos,
        trocoCentavos,
        suficiente,
        excedenteValido,
      } = calcularPagamentos(totalCentavos, pagamentos);
      if (Math.max(totalCentavos, pagoCentavos) > LIMITE_CENTAVOS)
        throw new AccessError("O valor da venda está acima do limite permitido.", 400);
      if (!suficiente) throw new AccessError("Pagamento insuficiente.", 400);
      if (!excedenteValido)
        throw new AccessError(
          "O excedente precisa ser coberto por dinheiro para dar troco.",
          400,
        );
      const sequence = await tx.sequenciaVenda.upsert({
        where: { empresaId: empresaId() },
        create: { empresaId: empresaId(), ultimoNumero: 1 },
        update: { ultimoNumero: { increment: 1 } },
      });
      for (const [id, quantity] of quantities) {
        await movimentarSaldo(
          tx,
          products.get(id)!,
          -quantity,
          config.permitirEstoqueNegativo,
          "Estoque insuficiente para concluir a venda.",
        );
      }
      const formaPagamento =
        pagamentos.length === 1 ? pagamentos[0].formaPagamento : "MULTIPLO";
      const sale = await tx.venda.create({
        data: {
          empresaId: empresaId(),
          operadorId: tenantContext().usuarioId,
          chaveIdempotencia,
          requisicaoHash,
          numero: sequence.ultimoNumero,
          formaPagamento,
          ...gravarCentavos({
            total: totalCentavos,
            valorRecebido: pagoCentavos,
            troco: trocoCentavos,
          }),
          caixaSessaoId: caixa.id,
          itens: {
            create: linhas.map(({ produtoId, quantidade, ...valores }) => ({
              produtoId,
              quantidade,
              ...gravarCentavos(valores),
            })),
          },
          pagamentos: {
            create: pagamentos.map((p) => ({
              formaPagamento: p.formaPagamento,
              ...gravarCentavos({ valor: p.valorCentavos }),
            })),
          },
        },
      });
      for (const [produtoId, quantidade] of quantities)
        await tx.movimentacaoEstoque.create({
          data: {
            empresaId: empresaId(),
            operadorId: tenantContext().usuarioId,
            produtoId,
            quantidade,
            tipo: "VENDA",
            motivo: `Venda #${sale.numero}`,
          },
        });
      await tx.movimentacaoCaixa.create({
        data: {
          empresaId: empresaId(),
          operadorId: tenantContext().usuarioId,
          caixaSessaoId: caixa.id,
          referenciaVendaId: sale.id,
          tipo: "VENDA",
          ...gravarCentavos({ valor: dinheiroCentavos - trocoCentavos }),
          descricao: `Venda #${sale.numero} (${formaPagamento})`,
        },
      });
      return sale;
    },
  );
}
export async function getCaixaAbertoOrNull() {
  return getCaixaAberto();
}
