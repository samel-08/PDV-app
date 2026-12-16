import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { MANAGERS, tenantRoute } from "@/lib/tenant-route";
import { csvVendas, periodoExportacao } from "@/lib/exportar-vendas";

/**
 * Exportação CSV das vendas da empresa autenticada. É leitura: continua disponível
 * com licença vencida ou suspensa, para o lojista levar seus dados.
 */
export async function GET(req: Request) {
  return tenantRoute(req, MANAGERS, async () => {
    const { searchParams } = new URL(req.url);
    let periodo;
    try {
      periodo = periodoExportacao(searchParams.get("inicio"), searchParams.get("fim"));
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Período inválido." },
        { status: 400 },
      );
    }
    const vendas = await prisma.venda.findMany({
      where: { createdAt: { gte: periodo.gte, lt: periodo.lt } },
      orderBy: { numero: "asc" },
      include: { pagamentos: true },
      take: 50_001,
    });
    if (vendas.length > 50_000)
      return NextResponse.json(
        { error: "Período com vendas demais. Reduza o intervalo." },
        { status: 413 },
      );
    return new Response(csvVendas(vendas), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="vendas-${periodo.inicio}-a-${periodo.fim}.csv"`,
      },
    });
  });
}
