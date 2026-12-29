import { tenantRoute, MANAGERS } from "@/lib/tenant-route";
import { NextResponse } from "next/server";
import { bancoOcupado } from "@/lib/transacao";
import { prisma } from "@/lib/db";

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(_req: Request, ctx: Ctx) {
  return tenantRoute(_req, MANAGERS, async () => {
    try {
      const { id } = await ctx.params;
      await prisma.categoria.delete({ where: { id } });
      return NextResponse.json({ ok: true });
    } catch (e: unknown) {
      if (bancoOcupado(e)) throw e; // tenantRoute responde 409, "tente novamente"
      const code =
        typeof e === "object" && e && "code" in e
          ? (e as { code?: string }).code
          : undefined;
      if (code === "P2003") {
        return NextResponse.json(
          { error: "Não foi possível excluir a categoria." },
          { status: 400 },
        );
      }
      return NextResponse.json(
        { error: "Categoria não encontrada." },
        { status: 404 },
      );
    }
  });
}

export const runtime = "nodejs";
