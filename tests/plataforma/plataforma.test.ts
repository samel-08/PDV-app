/**
 * Integração com as rotas reais, num banco descartável (SQLite, ou PostgreSQL
 * com PDV_TEST_POSTGRES_URL via npm run test:postgres): licença aplicada no
 * backend, painel da plataforma protegido e cobrança simulada idempotente.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { criarBancoTeste } from "../helpers/banco-teste";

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
  const banco = await criarBancoTeste("plataforma");
  const url = banco.url;
  process.env.DATABASE_URL = url;
  const setup = new PrismaClient({ datasources: { db: { url } } });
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
    await banco.preparar(setup);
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

    await t.test("checkout do lojista: Pix/cartão, idempotência, estados, estorno e isolamento", async () => {
      const r = {
        resumo: await import("../../src/app/api/assinatura/route"),
        checkout: await import("../../src/app/api/assinatura/checkout/route"),
        simulador: await import("../../src/app/api/assinatura/simulador/route"),
        plano: await import("../../src/app/api/admin/planos/[id]/route"),
      };
      const pagamentosVenda = await coreDb.pagamentoVenda.count();
      const checkout = (cookie: string, metodo: string, chave: string) =>
        r.checkout.POST(pedido("/api/assinatura/checkout", { method: "POST", cookie, body: { metodo, chaveIdempotencia: chave } }));
      const simular = (cookie: string, cobrancaId: string, acao: string) =>
        r.simulador.POST(pedido("/api/assinatura/simulador", { method: "POST", cookie, body: { cobrancaId, acao } }));
      const resultado = async (resposta: Promise<Response>) => (await (await resposta).json()).resultado;
      const expira = async () =>
        (await coreDb.licencaEmpresa.findFirstOrThrow({ where: { empresaId: "loja_a" }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] })).expiraEm.getTime();
      const status = async (id: string) => (await coreDb.cobrancaLicenca.findUniqueOrThrow({ where: { id } })).status;

      // Sem preço no plano não há checkout: o valor nunca vem do navegador.
      assert.equal((await checkout(lojaA, "PIX", "chave_sem_preco_0001")).status, 409);
      // Somente o ADMINISTRADOR da empresa.
      assert.equal((await r.resumo.GET(pedido("/api/assinatura", { cookie: operadorA }))).status, 403);
      assert.equal((await checkout(operadorA, "PIX", "chave_operador_0001")).status, 403);
      assert.equal((await checkout(lojaA, "BOLETO", "chave_boleto_000001")).status, 400);
      // Preço definido pelo Super Admin; cookie de loja não altera plano.
      assert.equal((await r.plano.PATCH(pedido(`/api/admin/planos/${planoId}`, { method: "PATCH", cookie: lojaA, body: { valorCentavos: 100 } }), params({ id: planoId }))).status, 401);
      assert.equal((await r.plano.PATCH(admin(`/api/admin/planos/${planoId}`, "PATCH", { valorCentavos: 8_990 }), params({ id: planoId }))).status, 200);
      assert.equal(await coreDb.auditLog.count({ where: { acao: "PLANO_ALTERADO" } }), 1);

      // Pix: mesma chave = mesma cobrança; nova chave reaproveita a pendente válida.
      const pix = await checkout(lojaA, "PIX", "chave_pix_a_000001");
      assert.equal(pix.status, 201);
      const cobrancaPix = await pix.json();
      assert.match(cobrancaPix.pixCopiaECola, /^SIMULADO-PIX-/);
      assert.equal((await (await checkout(lojaA, "PIX", "chave_pix_a_000001")).json()).id, cobrancaPix.id);
      assert.equal((await (await checkout(lojaA, "PIX", "chave_pix_a_000002")).json()).id, cobrancaPix.id);
      // Duplo clique simultâneo no cartão gera uma única cobrança.
      const [p1, p2] = await Promise.all([checkout(lojaA, "CARTAO", "chave_cartao_00001"), checkout(lojaA, "CARTAO", "chave_cartao_00001")]);
      const cartao = await p1.json();
      assert.equal((await p2.json()).id, cartao.id);
      assert.equal(cartao.pixCopiaECola, null);
      assert.equal(await coreDb.cobrancaLicenca.count({ where: { empresaId: "loja_a", status: "PENDENTE" } }), 2);

      // Outra empresa não vê nem altera a cobrança de A.
      assert.equal((await simular(lojaB, cobrancaPix.id, "aprovar")).status, 404);
      const resumoB = await (await r.resumo.GET(pedido("/api/assinatura", { cookie: lojaB }))).json();
      assert.ok(resumoB.cobrancas.every((c: { id: string }) => c.id !== cobrancaPix.id));

      // Consultar o status (polling do navegador) não altera nada.
      const antes = await expira();
      const resumoA = await (await r.resumo.GET(pedido("/api/assinatura", { cookie: lojaA }))).json();
      assert.equal(resumoA.plano.valorCentavos, 8_990);
      assert.equal(await expira(), antes);
      assert.equal(await status(cobrancaPix.id), "PENDENTE");

      // Aprovação do provedor (simulado, mesmo caminho do webhook) renova e guarda os dias.
      assert.equal(await resultado(simular(lojaA, cobrancaPix.id, "aprovar")), "PROCESSADO");
      const pago = await coreDb.cobrancaLicenca.findUniqueOrThrow({ where: { id: cobrancaPix.id } });
      assert.equal(pago.status, "PAGO");
      assert.equal(pago.diasConcedidos, 30);
      assert.equal(Math.round(((await expira()) - antes) / DIA), 30);

      // Estorno devolve exatamente os dias; repetir ou confirmar de novo não muda nada.
      assert.equal(await resultado(simular(lojaA, cobrancaPix.id, "estornar")), "PROCESSADO");
      assert.equal(await status(cobrancaPix.id), "ESTORNADO");
      assert.equal(await expira(), antes);
      await simular(lojaA, cobrancaPix.id, "estornar");
      assert.equal(await resultado(simular(lojaA, cobrancaPix.id, "aprovar")), "JA_PAGA");
      assert.equal(await expira(), antes);
      assert.equal(await coreDb.auditLog.count({ where: { acao: "LICENCA_DIAS_ESTORNADOS", empresaId: "loja_a" } }), 1);

      // Cartão expirado: confirmação tardia do provedor ainda é aceita.
      assert.equal(await resultado(simular(lojaA, cartao.id, "expirar")), "PROCESSADO");
      assert.equal(await status(cartao.id), "EXPIRADO");
      assert.equal(await resultado(simular(lojaA, cartao.id, "aprovar")), "PROCESSADO");
      assert.equal(Math.round(((await expira()) - antes) / DIA), 30);

      // Recusada: pagamento posterior vai para conferência manual, sem renovar.
      const recusada = await (await checkout(lojaA, "PIX", "chave_pix_a_000003")).json();
      assert.notEqual(recusada.id, cobrancaPix.id);
      await simular(lojaA, recusada.id, "recusar");
      assert.equal(await status(recusada.id), "CANCELADO");
      assert.equal(await resultado(simular(lojaA, recusada.id, "aprovar")), "IGNORADO");
      assert.equal(Math.round(((await expira()) - antes) / DIA), 30);

      // Duas confirmações simultâneas (eventos distintos) renovam uma única vez.
      const dupla = await (await checkout(lojaA, "PIX", "chave_pix_a_000004")).json();
      const base = await expira();
      const respostas = await Promise.all([simular(lojaA, dupla.id, "aprovar"), simular(lojaA, dupla.id, "aprovar")]);
      assert.deepEqual(respostas.map((x) => x.status), [200, 200]);
      assert.equal(Math.round(((await expira()) - base) / DIA), 30);

      // Com a licença restrita, pagar continua possível (rota liberada).
      await coreDb.licencaEmpresa.updateMany({ where: { empresaId: "loja_a" }, data: { expiraEm: new Date(Date.now() - 60 * DIA) } });
      assert.equal((await situacao(lojaA)).restrita, true);
      const restrita = await checkout(lojaA, "CARTAO", "chave_restrita_0001");
      assert.equal(restrita.status, 201);
      const pendenteRestrita = await restrita.json();
      // Simulador desligado (produção): 503 e nenhuma mudança.
      process.env.PDV_PAGAMENTO_SIMULADO = "false";
      try {
        assert.equal((await simular(lojaA, pendenteRestrita.id, "aprovar")).status, 503);
      } finally {
        process.env.PDV_PAGAMENTO_SIMULADO = "true";
      }
      assert.equal(await status(pendenteRestrita.id), "PENDENTE");
      assert.equal(await resultado(simular(lojaA, pendenteRestrita.id, "aprovar")), "PROCESSADO");
      assert.equal((await situacao(lojaA)).estado, "ATIVA");
      assert.equal(await coreDb.pagamentoVenda.count(), pagamentosVenda);
    });

    await t.test("health checks: liveness, readiness e configuração de produção", async () => {
      const vivo = await import("../../src/app/api/health/route");
      const pronto = await import("../../src/app/api/health/ready/route");
      const { problemasDeConfiguracao } = await import("../../src/lib/plataforma/saude");
      assert.equal((await vivo.GET()).status, 200);
      const resposta = await pronto.GET();
      assert.equal(resposta.status, 200);
      assert.deepEqual((await resposta.json()).verificacoes, { banco: "ok", schema: "ok", configuracao: "ok" });
      const producao = {
        NODE_ENV: "production",
        PDV_SESSION_SECRET: "x".repeat(64),
        APP_ORIGIN: "https://pdv.exemplo.invalid",
        PDV_COOKIE_SECURE: "true",
        DATABASE_URL: "postgresql://app@db.exemplo.invalid/pdv",
        PDV_PAGAMENTO_SIMULADO: "false",
        PDV_CHAVE_DADOS: "y".repeat(48),
      } as NodeJS.ProcessEnv;
      assert.deepEqual(problemasDeConfiguracao(producao), []);
      // Segundo fator do painel exige a chave de dados, diferente da chave das sessões.
      assert.deepEqual(problemasDeConfiguracao({ ...producao, PDV_CHAVE_DADOS: "" }), ["PDV_CHAVE_DADOS"]);
      assert.deepEqual(problemasDeConfiguracao({ ...producao, PDV_CHAVE_DADOS: "x".repeat(64) }), ["PDV_CHAVE_DADOS"]);
      assert.deepEqual(
        problemasDeConfiguracao({ ...producao, PDV_CHAVE_DADOS: "", PDV_ADMIN_2FA_OBRIGATORIO: "false" }),
        [],
      );
      assert.deepEqual(problemasDeConfiguracao({ ...producao, PDV_PAGAMENTO_SIMULADO: "true" }), ["PDV_PAGAMENTO_SIMULADO"]);
      assert.deepEqual(
        problemasDeConfiguracao({ ...producao, APP_ORIGIN: "http://x", PDV_COOKIE_SECURE: "false", DATABASE_URL: "file:./a.db" }).sort(),
        ["APP_ORIGIN", "DATABASE_URL", "PDV_COOKIE_SECURE"],
      );
    });
  } finally {
    await setup.$disconnect();
    await coreDb.$disconnect();
    await banco.remover();
  }
});
