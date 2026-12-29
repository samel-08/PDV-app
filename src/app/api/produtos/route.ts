import { AccessError } from "@/lib/tenant-context";
import { empresaId } from "@/lib/tenant-context";
import { tenantRoute, MANAGERS } from "@/lib/tenant-route";
import { CARGOS } from "@/lib/tenant-context";
import { NextResponse } from "next/server";
import { bancoOcupado } from "@/lib/transacao";
import type { Prisma } from "@prisma/client";
import { emReais, gravarCentavos, reais } from "@/lib/dinheiro";
import { prisma } from "@/lib/db";
import { mensagemDeErro, produtoCreateSchema } from "@/lib/validators";
import { markupFromPrecos, margemFromPrecos } from "@/lib/produto-precos";
import { contemTexto } from "@/lib/db-provedor";

export async function GET(req: Request) {
  return tenantRoute(req, CARGOS, async () => {
    const { searchParams } = new URL(req.url);
    const q = (searchParams.get("q") ?? "").trim();
    const ativo = searchParams.get("ativo") ?? "todos";
    const categoriaId = (searchParams.get("categoriaId") ?? "").trim();
    const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
    const pageSize = Math.min(
      100,
      Math.max(5, Number(searchParams.get("pageSize") ?? "10") || 10),
    );
    const where: Prisma.ProdutoWhereInput = {};

    if (q) {
      where.OR = [
        { nome: contemTexto(q) },
        { codigo: contemTexto(q) },
        { categoria: { nome: contemTexto(q) } },
      ];
    }
    if (ativo === "ativo") where.ativo = true;
    if (ativo === "inativo") where.ativo = false;
    if (categoriaId) where.categoriaId = categoriaId;

    const [total, rows] = await Promise.all([
      prisma.produto.count({ where }),
      prisma.produto.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: { categoria: { select: { id: true, nome: true } } },
      }),
    ]);

    return NextResponse.json({
      data: rows.map((p) => ({
        ...emReais(p),
        margemPercent: margemFromPrecos(p.precoCustoCentavos, p.precoVendaCentavos),
        lucroEstimado: reais(p.precoVendaCentavos - p.precoCustoCentavos),
      })),
      page,
      pageSize,
      total,
      totalPages: Math.ceil(total / pageSize) || 1,
    });
  });
}

export async function POST(req: Request) {
  return tenantRoute(req, MANAGERS, async () => {
    try {
      const parsed = produtoCreateSchema.parse(await req.json());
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
      const markupPercent = markupFromPrecos(
        parsed.precoCusto,
        parsed.precoVenda,
      );
      const { markupPercent: _drop, precoCusto, precoVenda, ...rest } = parsed;
      const p = await prisma.produto.create({
        data: {
          empresaId: empresaId(),
          ...rest,
          ...gravarCentavos({ precoCusto, precoVenda }),
          markupPercent,
        },
      });
      const full = await prisma.produto.findUnique({
        where: { id: p.id },
        include: { categoria: { select: { id: true, nome: true } } },
      });
      return NextResponse.json(full && emReais(full), { status: 201 });
    } catch (e: unknown) {
      if (bancoOcupado(e)) throw e; // tenantRoute responde 409, "tente novamente"
      const msg = mensagemDeErro(e, "Erro ao salvar.");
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
        { error: msg },
        { status: e instanceof AccessError ? e.status : 400 },
      );
    }
  });
}

export const runtime = "nodejs";
