import { NextResponse } from "next/server";
import { emReais, gravarCentavos } from "@/lib/dinheiro";
import { transacaoOperacional } from "@/lib/transacao";
import { empresaId, AccessError } from "@/lib/tenant-context";
import { tenantRoute, MANAGERS } from "@/lib/tenant-route";
import { caixaValorSchema } from "@/lib/validators";
import { travarCaixaAberto } from "@/lib/caixa-service";
export async function POST(req: Request) {
  return tenantRoute(req, MANAGERS, async () => {
    const body = caixaValorSchema.parse(await req.json());
    const result = await transacaoOperacional(async (tx) => {
      const session = await tx.caixaSessao.findFirst({
        where: { status: "ABERTO" },
      });
      if (!session) throw new AccessError("Não há caixa aberto.", 400);
      await travarCaixaAberto(tx, session.id);
      return tx.movimentacaoCaixa.create({
        data: {
          empresaId: empresaId(),
          caixaSessaoId: session.id,
          tipo: "SANGRIA",
          ...gravarCentavos({ valor: -body.valor }),
          descricao: body.descricao ?? "SANGRIA",
        },
      });
    });
    return NextResponse.json(emReais(result), { status: 201 });
  });
}
export const runtime = "nodejs";
