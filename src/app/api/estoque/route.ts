import { AccessError } from "@/lib/tenant-context";
import { empresaId } from "@/lib/tenant-context";
import { tenantRoute, MANAGERS } from "@/lib/tenant-route";
import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import {
  conferirSaldoLido,
  detalhesDoConflito,
  movimentarSaldo,
  travarProduto,
} from "@/lib/estoque-service";
import { prisma } from "@/lib/db";
import { bancoOcupado, transacaoOperacional } from "@/lib/transacao";
import { ajusteEstoqueSchema, mensagemDeErro } from "@/lib/validators";
import { contemTexto } from "@/lib/db-provedor";

export async function POST(req: Request) {
  return tenantRoute(req, MANAGERS, async () => {
    try {
      const body = ajusteEstoqueSchema.parse(await req.json());
      const { produtoId, tipo, quantidade, motivo, estoqueAnterior } = body;

      const novoEstoque = await transacaoOperacional(async (tx) => {
        await travarProduto(tx, produtoId);
        const produto = await tx.produto.findUnique({
          where: { id: produtoId },
        });
        if (!produto) throw new AccessError("Produto não encontrado.", 404);
        // Entrada e saída somam ao saldo atual; só o valor absoluto pode apagar vendas.
        if (tipo === "AJUSTE") conferirSaldoLido(produto, estoqueAnterior);
        const config = await tx.configSistema.findUniqueOrThrow({
          where: { empresaId: empresaId() },
        });
        const target = await movimentarSaldo(
          tx,
          produto,
          tipo === "AJUSTE"
            ? quantidade - produto.estoqueAtual
            : tipo === "ENTRADA"
              ? quantidade
              : -quantidade,
          config.permitirEstoqueNegativo,
        );
        await tx.movimentacaoEstoque.create({
          data: { empresaId: empresaId(), produtoId, tipo, quantidade, motivo },
        });
        return target;
      });

      return NextResponse.json({ ok: true, estoqueAtual: novoEstoque });
    } catch (e: unknown) {
      if (bancoOcupado(e)) throw e; // tenantRoute responde 409, "tente novamente"
      return NextResponse.json(
        { error: mensagemDeErro(e, "Erro no ajuste de estoque."), ...detalhesDoConflito(e) },
        { status: e instanceof AccessError ? e.status : 400 },
      );
    }
  });
}

export async function GET(req: Request) {
  return tenantRoute(req, MANAGERS, async () => {
    const { searchParams } = new URL(req.url);
    const produtoId = searchParams.get("produtoId");
    const q = (searchParams.get("q") ?? "").trim();
    const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
    const pageSize = Math.min(
      100,
      Math.max(10, Number(searchParams.get("pageSize") ?? "20") || 20),
    );

    const where: Prisma.MovimentacaoEstoqueWhereInput = {};
    if (produtoId) where.produtoId = produtoId;
    if (q) {
      where.produto = {
        OR: [{ nome: contemTexto(q) }, { codigo: contemTexto(q) }],
      };
    }

    const [total, movimentacoes] = await Promise.all([
      prisma.movimentacaoEstoque.count({ where }),
      prisma.movimentacaoEstoque.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          produto: {
            select: { nome: true, codigo: true, unidadeMedida: true },
          },
        },
      }),
    ]);

    return NextResponse.json({
      data: movimentacoes,
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize) || 1,
    });
  });
}

export const runtime = "nodejs";
