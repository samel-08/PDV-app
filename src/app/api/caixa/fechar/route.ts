import { NextResponse } from "next/server";
import { gravarCentavos, LIMITE_CENTAVOS } from "@/lib/dinheiro";
import { transacaoOperacional } from "@/lib/transacao";
import { empresaId, tenantContext, AccessError } from "@/lib/tenant-context";
import { MANAGERS, tenantRoute } from "@/lib/tenant-route";
import { caixaFecharSchema } from "@/lib/validators";
import { calcularRelatorioCaixa } from "@/lib/caixa-relatorio";
import { travarCaixaAberto } from "@/lib/caixa-service";
export async function POST(req: Request) {
  return tenantRoute(req, MANAGERS, async () => {
    const parsed = caixaFecharSchema.parse(await req.json());
    const id = await transacaoOperacional(async (tx) => {
      const session = await tx.caixaSessao.findFirst({
        where: { status: "ABERTO" },
      });
      if (!session) throw new AccessError("Não há caixa aberto.", 400);
      // Trava a sessão antes de somar: vendas concorrentes terminam antes da
      // soma ou falham depois do fechamento (PostgreSQL READ COMMITTED).
      await travarCaixaAberto(tx, session.id);
      const sum = await tx.movimentacaoCaixa.aggregate({
        where: { caixaSessaoId: session.id },
        _sum: { valorCentavos: true },
      });
      const expected = sum._sum.valorCentavos ?? 0;
      if (Math.abs(expected) > LIMITE_CENTAVOS)
        throw new AccessError("O saldo do caixa passou do limite. Registre uma sangria antes de fechar.", 409);
      const informed = parsed.saldoInformado ?? null;
      await tx.movimentacaoCaixa.create({
        data: {
          empresaId: empresaId(),
          operadorId: tenantContext().usuarioId,
          caixaSessaoId: session.id,
          tipo: "FECHAMENTO",
          ...gravarCentavos({ valor: 0 }),
          descricao: "Fechamento de caixa",
        },
      });
      await tx.caixaSessao.update({
        where: { id: session.id },
        data: {
          status: "FECHADO",
          fechadoEm: new Date(),
          ...gravarCentavos({
            saldoFinalEsperado: expected,
            saldoFinalInformado: informed,
            diferenca: informed === null ? null : informed - expected,
          }),
        },
      });
      return session.id;
    });
    return NextResponse.json({
      ok: true,
      relatorio: await calcularRelatorioCaixa(id),
    });
  });
}
export const runtime = "nodejs";
