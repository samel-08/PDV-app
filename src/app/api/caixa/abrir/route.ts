import { AccessError } from "@/lib/tenant-context";
import { empresaId } from "@/lib/tenant-context";
import { tenantRoute, MANAGERS } from "@/lib/tenant-route";
import { NextResponse } from "next/server";
import { emReais, gravarCentavos } from "@/lib/dinheiro";
import { bancoOcupado, transacaoOperacional } from "@/lib/transacao";
import { MOV_TIPO, getCaixaAberto } from "@/lib/caixa-service";
import { caixaAbrirSchema } from "@/lib/validators";

export async function POST(req: Request) {
  return tenantRoute(req, MANAGERS, async () => {
    try {
      const body = caixaAbrirSchema.parse(await req.json());
      const existente = await getCaixaAberto();
      if (existente) {
        return NextResponse.json(
          { error: "Já existe um caixa aberto." },
          { status: 400 },
        );
      }
      const sessao = await transacaoOperacional(async (tx) => {
        const s = await tx.caixaSessao.create({
          data: {
            empresaId: empresaId(),
            ...gravarCentavos({ valorInicial: body.valorInicial }),
            status: "ABERTO",
          },
        });
        await tx.movimentacaoCaixa.create({
          data: {
            empresaId: empresaId(),
            caixaSessaoId: s.id,
            tipo: MOV_TIPO.ABERTURA,
            ...gravarCentavos({ valor: body.valorInicial }),
            descricao: "Abertura de caixa",
          },
        });
        return s;
      });
      return NextResponse.json(emReais(sessao), { status: 201 });
    } catch (e: unknown) {
      if (bancoOcupado(e)) throw e; // tenantRoute responde 409, "tente novamente"
      const msg = e instanceof Error ? e.message : "Erro ao abrir caixa.";
      return NextResponse.json(
        { error: msg },
        { status: e instanceof AccessError ? e.status : 400 },
      );
    }
  });
}

export const runtime = "nodejs";
