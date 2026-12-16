/**
 * Integração com as rotas reais, num SQLite descartável: licença aplicada no
 * backend, painel da plataforma protegido e cobrança simulada idempotente.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";

const ORIGIN = "http://pdv.teste";
process.env.PDV_SESSION_SECRET = randomBytes(32).toString("hex");
process.env.APP_ORIGIN = ORIGIN;
process.env.PDV_COOKIE_SECURE = "false";
process.env.PDV_PAGAMENTO_SIMULADO = "true";
process.env.PDV_PAGAMENTO_SIMULADO_SEGREDO = randomBytes(32).toString("hex");
delete process.env.PDV_LICENCA_AVISO_DIAS;
delete process.env.PDV_LICENCA_TOLERANCIA_DIAS;
delete process.env.PDV_LICENCA_OBRIGATORIA;
const SENHA = "Somente-teste-123!A";
const DIA = 86_400_000;

type Handler = (req: Request, ctx?: unknown) => Promise<Response>;
function pedido(
  path: string,
  options: { method?: string; cookie?: string; body?: unknown; origin?: string; headers?: Record<string, string> } = {},
) {
  return new Request(ORIGIN + path, {
    method: options.method ?? "GET",
    headers: {
      origin: options.origin ?? ORIGIN,
      "content-type": "application/json",
      ...(options.cookie ? { cookie: options.cookie } : {}),
      ...(options.headers ?? {}),
    },
    body: options.body === undefined ? undefined : typeof options.body === "string" ? options.body : JSON.stringify(options.body),
  });
}
const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) });
function cookieDe(response: Response, nome: string) {
  const header = response.headers.get("set-cookie") ?? "";
  const match = header.match(new RegExp(`${nome}=([^;]*)`));
  assert.ok(match?.[1], `cookie ${nome} ausente`);
  return `${nome}=${match[1]}`;
}

test("plataforma: licenças, painel Super Admin e cobrança simulada", async (t) => {
  const parent = resolve("work/operational-tests");
  await mkdir(parent, { recursive: true });
  const directory = await mkdtemp(join(parent, "plataforma-"));
  const file = join(directory, "fixture.db");
  await writeFile(file, "");
  const url = `file:${file.replaceAll("\\", "/")}`;
  process.env.DATABASE_URL = url;
  const setup = new PrismaClient({ datasources: { db: { url } } });
  const { prepareDatabase } = await import("../../scripts/db/migrate");
  const { provision, provisionSuperAdmin } = await import("../../scripts/provision");
  const { coreDb } = await import("../../src/lib/db-core");
  const { createSessionJwt } = await import("../../src/lib/auth-session");
  const { assinarCorpoSimulado, CABECALHO_ASSINATURA } = await import(
    "../../src/lib/plataforma/cobranca/simulado"
  );
  const rotas = {
    login: await import("../../src/app/api/auth/login/route"),
    me: await import("../../src/app/api/auth/me/route"),
    produtos: await import("../../src/app/api/produtos/route"),
    categorias: await import("../../src/app/api/categorias/route"),
    vendas: await import("../../src/app/api/vendas/route"),
    exportar: await import("../../src/app/api/vendas/exportar/route"),
    abrir: await import("../../src/app/api/caixa/abrir/route"),
    fechar: await import("../../src/app/api/caixa/fechar/route"),
    adminLogin: await import("../../src/app/api/admin/auth/login/route"),
    adminLogout: await import("../../src/app/api/admin/auth/logout/route"),
    empresas: await import("../../src/app/api/admin/empresas/route"),
    empresa: await import("../../src/app/api/admin/empresas/[id]/route"),
    licenca: await import("../../src/app/api/admin/empresas/[id]/licenca/route"),
    cobrancas: await import("../../src/app/api/admin/empresas/[id]/cobrancas/route"),
    simular: await import("../../src/app/api/admin/cobrancas/[id]/simular/route"),
    planos: await import("../../src/app/api/admin/planos/route"),
    webhook: await import("../../src/app/api/webhooks/pagamentos/[provedor]/route"),
  };
  try {
    await prepareDatabase(setup);
    const a = await provision(setup, { empresaId: "loja_a", empresaNome: "Loja A", nome: "Dono A", email: "dono.a@example.invalid", password: SENHA });
    const b = await provision(setup, { empresaId: "loja_b", empresaNome: "Loja B", nome: "Dono B", email: "dono.b@example.invalid", password: SENHA });
    const caixaA = await provision(setup, { empresaId: "loja_a", nome: "Caixa A", email: "caixa.a@example.invalid", password: SENHA, cargo: "CAIXA" });
    const root = await provisionSuperAdmin(setup, { nome: "Plataforma", email: "root@example.invalid", password: SENHA });

    async function sessaoLoja(usuarioId: string, empresaId: string) {
      const sessaoId = randomUUID();
      await coreDb.sessaoUsuario.create({
        data: { id: sessaoId, usuarioId, empresaId, expiraEm: new Date(Date.now() + 3_600_000) },
      });
      return `pdv_session=${await createSessionJwt({ usuarioId, empresaId, sessaoId })}`;
    }
    const lojaA = await sessaoLoja(a.usuarioId, "loja_a");
    const lojaB = await sessaoLoja(b.usuarioId, "loja_b");
    const operadorA = await sessaoLoja(caixaA.usuarioId, "loja_a");
    async function entrarPainel(email = "root@example.invalid", senha = SENHA) {
      return rotas.adminLogin.POST(pedido("/api/admin/auth/login", { method: "POST", body: { email, senha } }));
    }
    const painelResp = await entrarPainel();
    assert.equal(painelResp.status, 200);
    const painel = cookieDe(painelResp, "pdv_admin_session");
    const admin = (path: string, method = "GET", body?: unknown) => pedido(path, { method, cookie: painel, body });

    await t.test("acesso indevido ao painel é recusado, inclusive por chamada direta", async () => {
      assert.equal((await rotas.empresas.GET(pedido("/api/admin/empresas"))).status, 401);
      assert.equal((await rotas.empresas.GET(pedido("/api/admin/empresas", { cookie: lojaA }))).status, 401);
      // Token operacional válido colocado no cookie do painel: audiência diferente.
      const forjado = lojaA.replace("pdv_session=", "pdv_admin_session=");
      assert.equal((await rotas.empresas.GET(pedido("/api/admin/empresas", { cookie: forjado }))).status, 401);
      assert.equal(
        (await rotas.empresas.POST(pedido("/api/admin/empresas", { method: "POST", cookie: forjado, body: {} }))).status,
        401,
      );
      // Dono de loja não entra no painel, mesmo com a senha correta.
      assert.equal((await entrarPainel("dono.a@example.invalid")).status, 401);
      assert.equal((await entrarPainel("root@example.invalid", "senha-errada-123456")).status, 401);
      // Super admin não entra na operação das lojas nem usa suas APIs.
      assert.equal(
        (await rotas.login.POST(pedido("/api/auth/login", { method: "POST", body: { usuario: "root@example.invalid", senha: SENHA } }))).status,
        401,
      );
      assert.equal((await rotas.produtos.GET(pedido("/api/produtos", { cookie: painel }))).status, 401);
      // Origem errada numa escrita do painel.
      assert.equal(
        (await rotas.planos.POST(pedido("/api/admin/planos", { method: "POST", cookie: painel, origin: "http://malicioso.invalid", body: { nome: "X", duracaoDias: 30 } }))).status,
        403,
      );
      // Papel relido do banco: rebaixado perde o acesso na próxima requisição.
      await coreDb.usuario.update({ where: { id: root.usuarioId }, data: { roleGlobal: null } });
      assert.equal((await rotas.empresas.GET(admin("/api/admin/empresas"))).status, 403);
      await coreDb.usuario.update({ where: { id: root.usuarioId }, data: { roleGlobal: "SUPER_ADMIN" } });
      assert.equal((await rotas.empresas.GET(admin("/api/admin/empresas"))).status, 200);
      // Logout revoga no servidor.
      const outra = cookieDe(await entrarPainel(), "pdv_admin_session");
      assert.equal((await rotas.adminLogout.POST(pedido("/api/admin/auth/logout", { method: "POST", cookie: outra }))).status, 200);
      assert.equal((await rotas.empresas.GET(pedido("/api/admin/empresas", { cookie: outra }))).status, 401);
    });

    let planoId = "";
    await t.test("plano, cadastro de empresa com licença e auditoria", async () => {
      const plano = await rotas.planos.POST(admin("/api/admin/planos", "POST", { nome: "Plano Completo", duracaoDias: 30 }));
      assert.equal(plano.status, 201);
      planoId = (await plano.json()).id;
      const criada = await rotas.empresas.POST(
        admin("/api/admin/empresas", "POST", {
          nome: "Loja C", adminNome: "Dono C", adminEmail: "dono.c@example.invalid", adminSenha: SENHA, planoId,
        }),
      );
      assert.equal(criada.status, 201);
      const { empresaId } = await criada.json();
      const repetida = await rotas.empresas.POST(
        admin("/api/admin/empresas", "POST", {
          nome: "Loja D", adminNome: "Outro", adminEmail: "dono.a@example.invalid", adminSenha: SENHA, planoId,
        }),
      );
      assert.equal(repetida.status, 409);
      assert.equal(await coreDb.empresa.count({ where: { nome: "Loja D" } }), 0);
      const login = await rotas.login.POST(pedido("/api/auth/login", { method: "POST", body: { usuario: "dono.c@example.invalid", senha: SENHA } }));
      assert.equal(login.status, 200);
      const detalhe = await (await rotas.empresa.GET(admin(`/api/admin/empresas/${empresaId}`), params({ id: empresaId }))).json();
      assert.equal(detalhe.situacao.estado, "ATIVA");
      assert.equal(detalhe.usuarios[0].email, "dono.c@example.invalid");
      assert.equal("senhaHash" in detalhe.usuarios[0], false);
      const log = await coreDb.auditLog.findFirstOrThrow({ where: { acao: "EMPRESA_CRIADA", empresaId } });
      assert.equal(log.createdByRole, "SUPER_ADMIN");
      assert.equal(log.usuarioId, root.usuarioId);
      assert.doesNotMatch(log.detalhes ?? "", /Somente-teste/);
      const lista = await (await rotas.empresas.GET(admin("/api/admin/empresas"))).json();
      assert.deepEqual(lista.map((e: { nome: string }) => e.nome), ["Loja A", "Loja B", "Loja C"]);
    });

    const acao = (empresaId: string, body: unknown) =>
      rotas.licenca.POST(admin(`/api/admin/empresas/${empresaId}/licenca`, "POST", body), params({ id: empresaId }));
    const novaCategoria = (cookie: string, nome: string) =>
      rotas.categorias.POST(pedido("/api/categorias", { method: "POST", cookie, body: { nome } }));
    const situacao = async (cookie: string) =>
      (await (await rotas.me.GET(pedido("/api/auth/me", { cookie }))).json()).licenca;
    const vencerA = (expiraEm: Date) =>
      coreDb.licencaEmpresa.updateMany({ where: { empresaId: "loja_a" }, data: { expiraEm } });

    await t.test("licença ativa, a vencer, vencida, renovada; B continua isolada", async () => {
      assert.equal((await acao("loja_a", { acao: "renovar" })).status, 409);
      assert.equal((await acao("loja_a", { acao: "atribuir", planoId })).status, 200);
      assert.equal((await situacao(lojaA)).estado, "ATIVA");
      assert.equal((await rotas.abrir.POST(pedido("/api/caixa/abrir", { method: "POST", cookie: lojaA, body: { valorInicial: 50 } }))).status, 201);
      assert.equal((await novaCategoria(lojaA, "Antes")).status, 201);

      await vencerA(new Date(Date.now() + 2 * DIA));
      const aviso = await situacao(lojaA);
      assert.equal(aviso.estado, "A_VENCER");
      assert.equal(aviso.restrita, false);
      assert.equal((await novaCategoria(lojaA, "Durante aviso")).status, 201);

      await vencerA(new Date(Date.now() - 2 * DIA));
      const vencida = await situacao(lojaA);
      assert.equal(vencida.estado, "VENCIDA");
      assert.equal(vencida.restrita, true);
      // Backend recusa escritas, inclusive venda e chamada direta do operador.
      const bloqueada = await novaCategoria(lojaA, "Bloqueada");
      assert.equal(bloqueada.status, 402);
      assert.equal((await bloqueada.json()).codigo, "LICENCA_RESTRITA");
      assert.equal((await rotas.vendas.POST(pedido("/api/vendas", { method: "POST", cookie: operadorA, body: {} }))).status, 402);
      // Consulta, histórico e exportação continuam.
      assert.equal((await rotas.produtos.GET(pedido("/api/produtos", { cookie: lojaA }))).status, 200);
      assert.equal((await rotas.vendas.GET(pedido("/api/vendas", { cookie: operadorA }))).status, 200);
      const csv = await rotas.exportar.GET(pedido("/api/vendas/exportar", { cookie: lojaA }));
      assert.equal(csv.status, 200);
      assert.match(csv.headers.get("content-type") ?? "", /text\/csv/);
      assert.match(await csv.text(), /Número;Data e hora;Status;Total/);
      // E o caixa do dia pode ser fechado.
      assert.equal((await rotas.fechar.POST(pedido("/api/caixa/fechar", { method: "POST", cookie: lojaA, body: { saldoInformado: 50 } }))).status, 200);
      // Empresa B (sem licença, instalação existente) não é afetada.
      assert.equal((await situacao(lojaB)).estado, "SEM_LICENCA");
      assert.equal((await novaCategoria(lojaB, "B livre")).status, 201);

      const renovar = await acao("loja_a", { acao: "renovar" });
      assert.equal(renovar.status, 200);
      const renovada = await situacao(lojaA);
      assert.equal(renovada.estado, "ATIVA");
      assert.ok(new Date(renovada.expiraEm).getTime() > Date.now() + 29 * DIA);
      assert.equal((await novaCategoria(lojaA, "Depois da renovação")).status, 201);
      // Os dados criados antes da restrição foram preservados.
      assert.equal(await coreDb.categoria.count({ where: { empresaId: "loja_a" } }), 3);
    });

    await t.test("suspensão, cancelamento e reativação segura, todos auditados", async () => {
      assert.equal((await acao("loja_a", { acao: "suspender" })).status, 400);
      assert.equal((await acao("loja_a", { acao: "suspender", motivo: "Teste de suspensão" })).status, 200);
      assert.equal((await situacao(lojaA)).estado, "SUSPENSA");
      assert.equal((await novaCategoria(lojaA, "Suspensa")).status, 402);
      assert.equal((await rotas.produtos.GET(pedido("/api/produtos", { cookie: lojaA }))).status, 200);
      assert.equal((await acao("loja_a", { acao: "suspender", motivo: "De novo" })).status, 409);
      assert.equal((await acao("loja_a", { acao: "reativar" })).status, 200);
      assert.equal((await situacao(lojaA)).estado, "ATIVA");

      assert.equal((await acao("loja_a", { acao: "cancelar", motivo: "Teste de cancelamento" })).status, 200);
      assert.equal((await situacao(lojaA)).estado, "CANCELADA");
      assert.equal((await acao("loja_a", { acao: "renovar" })).status, 409);
      assert.equal((await acao("loja_a", { acao: "reativar", motivo: "Cliente voltou" })).status, 200);
      assert.equal((await novaCategoria(lojaA, "Reativada")).status, 201);
      // Reativar não renova: vencida continua restrita até renovar.
      await vencerA(new Date(Date.now() - DIA));
      await acao("loja_a", { acao: "suspender", motivo: "Inadimplência" });
      await acao("loja_a", { acao: "reativar" });
      assert.equal((await situacao(lojaA)).estado, "VENCIDA");
      await acao("loja_a", { acao: "renovar", dias: 30 });
      assert.equal((await situacao(lojaA)).estado, "ATIVA");

      const acoes = (
        await coreDb.auditLog.findMany({ where: { empresaId: "loja_a", createdByRole: "SUPER_ADMIN" }, orderBy: { createdAt: "asc" } })
      ).map((l) => l.acao);
      for (const esperado of ["LICENCA_CRIADA", "LICENCA_RENOVADA", "LICENCA_SUSPENSA", "LICENCA_REATIVADA", "LICENCA_CANCELADA"])
        assert.ok(acoes.includes(esperado), esperado);
      assert.equal((await rotas.licenca.POST(pedido("/api/admin/empresas/loja_a/licenca", { method: "POST", cookie: lojaA, body: { acao: "renovar" } }), params({ id: "loja_a" }))).status, 401);
    });

    await t.test("cobrança simulada: webhook autenticado, idempotente e separado das vendas", async () => {
      const pagamentosVenda = await coreDb.pagamentoVenda.count();
      const criada = await rotas.cobrancas.POST(admin("/api/admin/empresas/loja_a/cobrancas", "POST", { planoId, valorCentavos: 12_990 }), params({ id: "loja_a" }));
      assert.equal(criada.status, 201);
      const cobranca = await criada.json();
      assert.match(cobranca.providerRef, /^sim_/);
      const antes = (await coreDb.licencaEmpresa.findFirstOrThrow({ where: { empresaId: "loja_a" } })).expiraEm;
      const enviar = (corpo: string, assinatura = assinarCorpoSimulado(corpo, process.env.PDV_PAGAMENTO_SIMULADO_SEGREDO!), provedor = "simulado") =>
        rotas.webhook.POST(
          pedido(`/api/webhooks/pagamentos/${provedor}`, { method: "POST", body: corpo, origin: "https://provedor.invalid", headers: { [CABECALHO_ASSINATURA]: assinatura } }),
          params({ provedor }),
        );
      const evento = JSON.stringify({ id: "evt_teste_0001", tipo: "PAGAMENTO_CONFIRMADO", cobranca: cobranca.providerRef, valorCentavos: 12_990 });

      assert.equal((await enviar(evento, "0".repeat(64))).status, 401);
      assert.equal((await enviar(evento, "x")).status, 401);
      assert.equal((await enviar(evento, undefined, "asaas")).status, 404);
      assert.equal(await coreDb.webhookEvent.count(), 0);

      const primeiro = await enviar(evento);
      assert.equal(primeiro.status, 200);
      assert.equal((await primeiro.json()).resultado, "PROCESSADO");
      const depois = (await coreDb.licencaEmpresa.findFirstOrThrow({ where: { empresaId: "loja_a" } })).expiraEm;
      assert.equal(Math.round((depois.getTime() - antes.getTime()) / DIA), 30);
      assert.equal((await coreDb.cobrancaLicenca.findUniqueOrThrow({ where: { id: cobranca.id } })).status, "PAGO");

      assert.equal((await (await enviar(evento)).json()).resultado, "DUPLICADO");
      const outroEvento = JSON.stringify({ id: "evt_teste_0002", tipo: "PAGAMENTO_CONFIRMADO", cobranca: cobranca.providerRef });
      assert.equal((await (await enviar(outroEvento)).json()).resultado, "JA_PAGA");
      assert.equal(
        (await coreDb.licencaEmpresa.findFirstOrThrow({ where: { empresaId: "loja_a" } })).expiraEm.getTime(),
        depois.getTime(),
      );
      assert.equal(await coreDb.auditLog.count({ where: { acao: "LICENCA_RENOVADA", createdByRole: "SISTEMA" } }), 1);

      // Valor divergente não renova e fica registrado para conferência.
      const segunda = await (await rotas.cobrancas.POST(admin("/api/admin/empresas/loja_a/cobrancas", "POST", { planoId, valorCentavos: 5_000 }), params({ id: "loja_a" }))).json();
      const divergente = JSON.stringify({ id: "evt_teste_0003", tipo: "PAGAMENTO_CONFIRMADO", cobranca: segunda.providerRef, valorCentavos: 1 });
      assert.equal((await (await enviar(divergente)).json()).resultado, "IGNORADO");
      assert.equal((await coreDb.cobrancaLicenca.findUniqueOrThrow({ where: { id: segunda.id } })).status, "PENDENTE");
      assert.match((await coreDb.webhookEvent.findFirstOrThrow({ where: { eventId: "evt_teste_0003" } })).erro ?? "", /diferente/);

      // Botão do painel usa o mesmo processamento.
      const simulado = await rotas.simular.POST(admin(`/api/admin/cobrancas/${segunda.id}/simular`, "POST"), params({ id: segunda.id }));
      assert.equal((await simulado.json()).licencaRenovada, true);
      assert.equal((await rotas.simular.POST(admin(`/api/admin/cobrancas/${segunda.id}/simular`, "POST"), params({ id: segunda.id }))).status, 200);
      assert.equal(await coreDb.auditLog.count({ where: { acao: "LICENCA_RENOVADA", createdByRole: "SISTEMA" } }), 2);
      // Mensalidade nunca vira pagamento de venda do lojista.
      assert.equal(await coreDb.pagamentoVenda.count(), pagamentosVenda);
    });
  } finally {
    await setup.$disconnect();
    await coreDb.$disconnect();
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
