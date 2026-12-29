import { tenantRoute, MANAGERS } from "@/lib/tenant-route";
import { NextResponse } from "next/server";
import { emReais } from "@/lib/dinheiro";
import { prisma } from "@/lib/db";
import { calcularRelatorioCaixa } from "@/lib/caixa-relatorio";

export async function GET(req: Request) {
  return tenantRoute(req, MANAGERS, async () => {
    const { searchParams } = new URL(req.url);
    const sessaoId = searchParams.get("sessaoId");

    if (sessaoId) {
      const relatorio = await calcularRelatorioCaixa(sessaoId);
      if (!relatorio) {
        return NextResponse.json(
          { error: "Sessao nao encontrada." },
          { status: 404 },
        );
      }
      return NextResponse.json(relatorio);
    }

    const sessoes = await prisma.caixaSessao.findMany({
      where: { status: "FECHADO" },
      orderBy: { fechadoEm: "desc" },
      take: 20,
      select: {
        id: true,
        abertoEm: true,
        fechadoEm: true,
        valorInicialCentavos: true,
        saldoFinalEsperadoCentavos: true,
        saldoFinalInformadoCentavos: true,
        diferencaCentavos: true,
      },
    });

    return NextResponse.json({ data: sessoes.map(emReais) });
  });
}

export const runtime = "nodejs";
