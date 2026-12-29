import { AccessError } from "@/lib/tenant-context";
import { empresaId } from "@/lib/tenant-context";
import { tenantRoute, MANAGERS } from "@/lib/tenant-route";
import { NextResponse } from "next/server";
import { emReais, gravarCentavos } from "@/lib/dinheiro";
import { prisma } from "@/lib/db";
import { conferirSaldoLido, detalhesDoConflito, travarProduto } from "@/lib/estoque-service";
import { bancoOcupado, transacaoOperacional } from "@/lib/transacao";
import { mensagemDeErro, produtoUpdateSchema } from "@/lib/validators";
import { markupFromPrecos } from "@/lib/produto-precos";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, ctx: Ctx) {
  return tenantRoute(req, MANAGERS, async () => {
    try {
      const { id } = await ctx.params;
      const parsed = produtoUpdateSchema.parse(await req.json());
      if (parsed.categoriaId) {
        const cat = await prisma.categoria.findUnique({
          where: { id: parsed.categoriaId },
        });
        if (!cat)
          return NextResponse.json(
            { error: "Categoria não encontrada." },
            { status: 400 },
          );
      }
      const { markupPercent: _m, precoCusto, precoVenda, estoqueAtual, estoqueAnterior, ...rest } = parsed;
      const full = await transacaoOperacional(async (tx) => {
        // Com a linha travada, uma venda simultânea entra inteira antes ou depois.
        if (!(await travarProduto(tx, id))) throw new AccessError("Produto não encontrado.", 404);
        const cur = await tx.produto.findUniqueOrThrow({ where: { id } });
        if (estoqueAtual !== undefined) conferirSaldoLido(cur, estoqueAnterior);
        await tx.produto.update({
          where: { id },
          data: {
            empresaId: empresaId(),
            ...rest,
            ...(estoqueAtual === undefined ? {} : { estoqueAtual }),
            ...(precoCusto === undefined ? {} : gravarCentavos({ precoCusto })),
            ...(precoVenda === undefined ? {} : gravarCentavos({ precoVenda })),
            markupPercent: markupFromPrecos(
              precoCusto ?? cur.precoCustoCentavos,
              precoVenda ?? cur.precoVendaCentavos,
            ),
          },
        });
        return tx.produto.findUnique({
          where: { id },
          include: { categoria: { select: { id: true, nome: true } } },
        });
      });
      return NextResponse.json(full && emReais(full));
    } catch (e: unknown) {
      if (bancoOcupado(e)) throw e; // tenantRoute responde 409, "tente novamente"
      const msg = mensagemDeErro(e, "Erro ao atualizar.");
      if (
        typeof e === "object" &&
        e &&
        "code" in e &&
        (e as { code?: string }).code === "P2002"
      ) {
        return NextResponse.json(
          { error: "Já existe um produto com este código." },
          { status: 409 },
        );
      }
      return NextResponse.json(
        { error: msg, ...detalhesDoConflito(e) },
        { status: e instanceof AccessError ? e.status : 400 },
      );
    }
  });
}

export async function DELETE(_req: Request, ctx: Ctx) {
  return tenantRoute(_req, MANAGERS, async () => {
    try {
      const { id } = await ctx.params;
      await prisma.produto.delete({ where: { id } });
      return NextResponse.json({ ok: true });
    } catch (e: unknown) {
      if (bancoOcupado(e)) throw e;
      const code =
        typeof e === "object" && e && "code" in e
          ? (e as { code?: string }).code
          : undefined;
      if (code === "P2003") {
        return NextResponse.json(
          { error: "Não é possível excluir: produto vinculado a vendas." },
          { status: 409 },
        );
      }
      return NextResponse.json(
        { error: "Produto não encontrado ou indisponível para exclusão." },
        { status: code === "P2025" ? 404 : 400 },
      );
    }
  });
}

export const runtime = "nodejs";
