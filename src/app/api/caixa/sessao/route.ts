import { tenantRoute } from "@/lib/tenant-route";
import { CARGOS } from "@/lib/tenant-context";
import { NextResponse } from "next/server";
import { emReais, reais } from "@/lib/dinheiro";
import { prisma } from "@/lib/db";
import {
  calcularSaldoSessao,
  getCaixaAberto,
  totaisMovimentacao,
} from "@/lib/caixa-service";

export async function GET(req: Request) {
  return tenantRoute(req, CARGOS, async () => {
    const sessao = await getCaixaAberto();
    if (!sessao) {
      const ultimoFechado = await prisma.caixaSessao.findFirst({
        where: { status: "FECHADO" },
        orderBy: [{ fechadoEm: "desc" }, { abertoEm: "desc" }],
        select: {
          id: true,
          fechadoEm: true,
          saldoFinalEsperadoCentavos: true,
          saldoFinalInformadoCentavos: true,
        },
      });

      if (!ultimoFechado) {
        return NextResponse.json({
          aberto: false,
          sessao: null,
          sugestaoAbertura: null,
        });
      }

      const saldoBase =
        ultimoFechado.saldoFinalInformadoCentavos ??
        ultimoFechado.saldoFinalEsperadoCentavos ??
        (await calcularSaldoSessao(ultimoFechado.id));

      return NextResponse.json({
        aberto: false,
        sessao: null,
        sugestaoAbertura: {
          saldo: reais(saldoBase),
          fechadoEm: ultimoFechado.fechadoEm,
        },
      });
    }
    const saldo = await calcularSaldoSessao(sessao.id);
    const { entradas, saidas } = await totaisMovimentacao(sessao.id);
    return NextResponse.json({
      aberto: true,
      sugestaoAbertura: null,
      sessao: {
        ...emReais(sessao),
        saldo: reais(saldo),
        totalEntradas: reais(entradas),
        totalSaidas: reais(saidas),
      },
    });
  });
}

export const runtime = "nodejs";
