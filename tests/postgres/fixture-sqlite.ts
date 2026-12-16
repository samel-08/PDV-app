/**
 * Origem da transferência (executado com o cliente Prisma SQLite, antes de
 * scripts/test-postgres.mjs gerar o cliente PostgreSQL): duas empresas com
 * vendas, caixa, licença, cobrança, auditoria, sessão e uma data legada em TEXT.
 */
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { prepareDatabase } from "../../scripts/db/migrate";
import { provision } from "../../scripts/provision";

async function main() {
  const arquivo = resolve(process.env.PDV_TEST_SQLITE_ORIGEM ?? "");
  if (!arquivo.startsWith(resolve("work/postgres-tests")))
    throw new Error("Origem descartável obrigatória em work/postgres-tests.");
  await rm(dirname(arquivo), { recursive: true, force: true });
  await mkdir(dirname(arquivo), { recursive: true });
  await writeFile(arquivo, "");
  const db = new PrismaClient({ datasources: { db: { url: `file:${arquivo.replaceAll("\\", "/")}` } } });
  try {
    await prepareDatabase(db);
    const plano = await db.plano.create({ data: { nome: "Mensal", duracaoDias: 30, valorCentavos: 8_990 } });
    for (const [i, id] of ["origem_a", "origem_b"].entries()) {
      const { usuarioId } = await provision(db, {
        empresaId: id,
        empresaNome: `Origem ${i}`,
        nome: `Dono ${i}`,
        email: `dono.${id}@example.invalid`,
        password: "Somente-teste-123!A",
      });
      const categoria = await db.categoria.create({ data: { empresaId: id, nome: "Mercearia" } });
      const produto = await db.produto.create({
        data: {
          empresaId: id, codigo: `P${i}`, nome: "Café 500g", unidadeMedida: "UN",
          precoCusto: 10.1, precoVenda: 18.9, estoqueAtual: 7.5, categoriaId: categoria.id,
        },
      });
      const caixa = await db.caixaSessao.create({ data: { empresaId: id, operadorId: usuarioId, valorInicial: 100 } });
      for (let n = 1; n <= 3; n++) {
        const venda = await db.venda.create({
          data: {
            empresaId: id, numero: n, total: 37.8, formaPagamento: "PIX", valorRecebido: 37.8, troco: 0,
            caixaSessaoId: caixa.id, operadorId: usuarioId, chaveIdempotencia: `${id}-${n}`,
          },
        });
        await db.itensVenda.create({
          data: { empresaId: id, vendaId: venda.id, produtoId: produto.id, quantidade: 2, precoUnitario: 18.9, precoCustoSnapshot: 10.1, subtotal: 37.8 },
        });
        await db.pagamentoVenda.create({ data: { empresaId: id, vendaId: venda.id, formaPagamento: "PIX", valor: 37.8 } });
        await db.movimentacaoCaixa.create({
          data: { empresaId: id, caixaSessaoId: caixa.id, tipo: "VENDA", valor: 37.8, referenciaVendaId: venda.id, operadorId: usuarioId },
        });
      }
      await db.sequenciaVenda.upsert({ where: { empresaId: id }, create: { empresaId: id, ultimoNumero: 3 }, update: { ultimoNumero: 3 } });
      await db.licencaEmpresa.create({ data: { empresaId: id, planoId: plano.id, inicioEm: new Date(), expiraEm: new Date(Date.now() + 10 * 86_400_000) } });
      await db.cobrancaLicenca.create({
        data: { empresaId: id, planoId: plano.id, provider: "SIMULADO", providerRef: `sim_${id}`, valor: "89.90", status: "PAGO", pagoEm: new Date(), metodo: "PIX", diasConcedidos: 30 },
      });
      await db.sessaoUsuario.create({ data: { id: randomUUID(), usuarioId, empresaId: id, expiraEm: new Date(Date.now() + 3_600_000) } });
    }
    await db.webhookEvent.create({ data: { provider: "SIMULADO", eventId: "evt_origem_1", tipo: "PAGAMENTO_CONFIRMADO", payload: "{}", processado: true } });
    // Linha legada: data gravada como TEXT por SQL antigo.
    await db.$executeRawUnsafe(`UPDATE "Categoria" SET "createdAt" = '2024-05-01 10:00:00' WHERE "empresaId" = 'origem_a'`);
  } finally {
    await db.$disconnect();
  }
  console.log(`Origem SQLite de teste criada em ${arquivo}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
