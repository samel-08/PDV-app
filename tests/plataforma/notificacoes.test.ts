/**
 * Avisos de vencimento da assinatura e regras de cobrança do Super Admin, pelas
 * rotas reais e num banco descartável (SQLite, ou PostgreSQL real com
 * npm run test:postgres): deduplicação, isolamento, acesso ao checkout e
 * envio por e-mail sem duplicidade.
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
process.env.PDV_EMAIL_PROVEDOR = "simulado";
process.env.PDV_EMAIL_SIMULADO_ARQUIVO = "false";
delete process.env.PDV_LICENCA_AVISO_DIAS;
delete process.env.PDV_LICENCA_TOLERANCIA_DIAS;
delete process.env.PDV_LICENCA_OBRIGATORIA;
const SENHA = "Somente-teste-123!A";
const DIA = 86_400_000;

function pedido(path: string, options: { method?: string; cookie?: string; body?: unknown } = {}) {
  return new Request(ORIGIN + path, {
    method: options.method ?? "GET",
    headers: {
      origin: ORIGIN,
      "content-type": "application/json",
      ...(options.cookie ? { cookie: options.cookie } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}
function cookieDe(response: Response, nome: string) {
  const match = (response.headers.get("set-cookie") ?? "").match(new RegExp(`${nome}=([^;]*)`));
  assert.ok(match?.[1], `cookie ${nome} ausente`);
  return `${nome}=${match[1]}`;
}
type Aviso = { id: string; tipo: string; titulo: string; link: string | null; lidaEm: string | null };

test("avisos de vencimento e regras de cobrança", async (t) => {
  const banco = await criarBancoTeste("avisos");
  process.env.DATABASE_URL = banco.url;
  const setup = new PrismaClient({ datasources: { db: { url: banco.url } } });
  const { provision, provisionSuperAdmin } = await import("../../scripts/provision");
  const { coreDb } = await import("../../src/lib/db-core");
  const { createSessionJwt } = await import("../../src/lib/auth-session");
  const { fimDoDia } = await import("../../src/lib/plataforma/licenca-regras");
  const { processarAvisos } = await import("../../src/lib/plataforma/notificacoes");
  const email = await import("../../src/lib/email");
  const rotas = {
    me: await import("../../src/app/api/auth/me/route"),
    avisos: await import("../../src/app/api/notificacoes/route"),
    lidas: await import("../../src/app/api/notificacoes/lidas/route"),
    vendas: await import("../../src/app/api/vendas/route"),
    adminLogin: await import("../../src/app/api/admin/auth/login/route"),
    configuracoes: await import("../../src/app/api/admin/configuracoes/route"),
  };
  try {
    await banco.preparar(setup);
    const a = await provision(setup, { empresaId: "loja_a", empresaNome: "Loja A", nome: "Dono A", email: "dono.a@example.com", password: SENHA });
    const b = await provision(setup, { empresaId: "loja_b", empresaNome: "Loja B", nome: "Dono B", email: "dono.b@example.com", password: SENHA });
    const gerente = await provision(setup, { empresaId: "loja_a", nome: "Gerente A", email: "gerente.a@example.com", password: SENHA, cargo: "GERENTE" });
    const caixa = await provision(setup, { empresaId: "loja_a", nome: "Caixa A", email: "caixa.a@example.com", password: SENHA, cargo: "CAIXA" });
    await provisionSuperAdmin(setup, { nome: "Plataforma", email: "root@example.com", password: SENHA });
    await setup.empresa.update({ where: { id: "loja_a" }, data: { email: "financeiro@loja-a.example.com" } });
    const plano = await setup.plano.create({ data: { nome: "Mensal", duracaoDias: 30, valorCentavos: 9900 } });
    const licenca = await setup.licencaEmpresa.create({
      data: { empresaId: "loja_a", planoId: plano.id, expiraEm: fimDoDia(new Date(Date.now() + 2 * DIA)) },
    });
    await setup.licencaEmpresa.create({
      data: { empresaId: "loja_b", planoId: plano.id, expiraEm: fimDoDia(new Date(Date.now() + 90 * DIA)) },
    });

    async function sessao(usuarioId: string, empresaId: string) {
      const sessaoId = randomUUID();
      await coreDb.sessaoUsuario.create({
        data: { id: sessaoId, usuarioId, empresaId, expiraEm: new Date(Date.now() + 3_600_000) },
      });
      return `pdv_session=${await createSessionJwt({ usuarioId, empresaId, sessaoId })}`;
    }
    const lojaA = await sessao(a.usuarioId, "loja_a");
    const lojaB = await sessao(b.usuarioId, "loja_b");
    const gerenteA = await sessao(gerente.usuarioId, "loja_a");
    const caixaA = await sessao(caixa.usuarioId, "loja_a");
    const consultar = async (cookie: string) => {
      const r = await rotas.avisos.GET(pedido("/api/notificacoes", { cookie }));
      assert.equal(r.status, 200);
      return (await r.json()) as { naoLidas: number; avisos: Aviso[] };
    };
    const marcar = (cookie: string, ids?: string[]) =>
      rotas.lidas.POST(pedido("/api/notificacoes/lidas", { method: "POST", cookie, body: ids ? { ids } : {} }));
    const mudarVencimento = (expiraEm: Date) =>
      setup.licencaEmpresa.update({ where: { id: licenca.id }, data: { expiraEm } });

    await t.test("antecedência: um único aviso mesmo com consultas simultâneas", async () => {
      const respostas = await Promise.all(Array.from({ length: 6 }, () => consultar(lojaA)));
      assert.ok(respostas.every((r) => r.naoLidas === 1));
      assert.equal(await setup.notificacaoEmpresa.count({ where: { empresaId: "loja_a" } }), 1);
      const [aviso] = respostas[0].avisos;
      assert.equal(aviso.tipo, "LICENCA_ANTECEDENCIA");
      assert.equal(aviso.link, "/assinatura", "administrador recebe o atalho para pagar");
      assert.equal((await consultar(gerenteA)).avisos[0].link, null, "gerente vê o aviso, sem o checkout");
      assert.equal((await rotas.avisos.GET(pedido("/api/notificacoes", { cookie: caixaA }))).status, 403);
      assert.equal((await rotas.avisos.GET(pedido("/api/notificacoes"))).status, 401);
      assert.deepEqual((await consultar(lojaB)).avisos, [], "a outra empresa não vê");
    });

    await t.test("outra empresa não marca avisos alheios", async () => {
      const [aviso] = (await consultar(lojaA)).avisos;
      const r = await marcar(lojaB, [aviso.id]);
      assert.equal(r.status, 200);
      assert.equal((await r.json()).marcadas, 0);
      assert.equal((await consultar(lojaA)).naoLidas, 1);
    });

    await t.test("dia do vencimento e atraso; renovação resolve pendências antigas", async () => {
      await mudarVencimento(fimDoDia(new Date()));
      let dados = await consultar(lojaA);
      assert.deepEqual(dados.avisos.map((x) => [x.tipo, Boolean(x.lidaEm)]), [
        ["LICENCA_VENCIMENTO", false],
        ["LICENCA_ANTECEDENCIA", true],
      ]);
      assert.equal(dados.naoLidas, 1);
      await mudarVencimento(fimDoDia(new Date(Date.now() - 2 * DIA)));
      dados = await consultar(lojaA);
      assert.equal(dados.avisos[0].tipo, "LICENCA_ATRASO");
      assert.match(dados.avisos[0].titulo, /Assinatura vencida em/);
      // Licença vencida: vendas bloqueadas, mas ler e marcar avisos continua possível.
      const venda = await rotas.vendas.POST(pedido("/api/vendas", { method: "POST", cookie: lojaA, body: {} }));
      assert.equal(venda.status, 402);
      const r = await marcar(lojaA);
      assert.equal(r.status, 200);
      assert.equal((await r.json()).marcadas, 1);
      assert.equal((await consultar(lojaA)).naoLidas, 0);
      assert.equal(await setup.notificacaoEmpresa.count({ where: { empresaId: "loja_a" } }), 3);
    });

    await t.test("Super Admin define antecedência e tolerância; auditado e aplicado na hora", async () => {
      const login = await rotas.adminLogin.POST(
        pedido("/api/admin/auth/login", { method: "POST", body: { email: "root@example.com", senha: SENHA } }),
      );
      assert.equal(login.status, 200);
      const painel = cookieDe(login, "pdv_admin_session");
      const atual = await (await rotas.configuracoes.GET(pedido("/api/admin/configuracoes", { cookie: painel }))).json();
      assert.deepEqual([atual.origem, atual.avisoDias, atual.toleranciaDias], ["ambiente", 3, 0]);
      const salvar = (cookie: string, body: unknown) =>
        rotas.configuracoes.PUT(pedido("/api/admin/configuracoes", { method: "PUT", cookie, body }));
      assert.equal((await salvar(lojaA, { avisoDias: 7, toleranciaDias: 5 })).status, 401);
      assert.equal((await salvar(painel, { avisoDias: 61, toleranciaDias: 0 })).status, 400);
      assert.equal((await salvar(painel, { avisoDias: 2.5, toleranciaDias: 0 })).status, 400);
      assert.equal((await salvar(painel, { avisoDias: -1, toleranciaDias: 0 })).status, 400);
      const r = await salvar(painel, { avisoDias: 7, toleranciaDias: 5 });
      assert.equal(r.status, 200);
      assert.deepEqual(
        (({ origem, avisoDias, toleranciaDias }) => [origem, avisoDias, toleranciaDias])(await r.json()),
        ["painel", 7, 5],
      );
      const auditoria = await setup.auditLog.findFirst({ where: { acao: "PLATAFORMA_CONFIGURACAO_ALTERADA" } });
      assert.equal(auditoria?.createdByRole, "SUPER_ADMIN");
      // Vencida há 2 dias com 5 de tolerância: volta a operar, com aviso.
      const me = await (await rotas.me.GET(pedido("/api/auth/me", { cookie: lojaA }))).json();
      assert.deepEqual([me.licenca.estado, me.licenca.restrita], ["EM_TOLERANCIA", false]);
      // Renovada para daqui a 6 dias: com 7 de antecedência, novo aviso no novo período.
      await mudarVencimento(fimDoDia(new Date(Date.now() + 6 * DIA)));
      const dados = await consultar(lojaA);
      assert.equal(dados.avisos[0].tipo, "LICENCA_ANTECEDENCIA");
      assert.equal(dados.naoLidas, 1);
    });

    await t.test("rotina periódica envia cada aviso por e-mail uma única vez", async () => {
      email.limparCaixaDeSaidaSimulada();
      // Duas execuções ao mesmo tempo (por exemplo, dois agendadores) não duplicam.
      const [x, y] = await Promise.all([processarAvisos(), processarAvisos()]);
      const enviados = email.caixaDeSaidaSimulada();
      assert.deepEqual(enviados.map((m) => m.para).sort(), ["dono.a@example.com", "financeiro@loja-a.example.com"]);
      assert.equal(x.emailsEnviados + y.emailsEnviados, 2);
      assert.ok(enviados.every((m) => m.categoria === "assinatura" && m.texto.includes(`${ORIGIN}/assinatura`)));
      assert.ok(enviados.every((m) => !m.para.includes("gerente") && !m.para.includes("caixa")));
      const repetida = await processarAvisos();
      assert.equal(repetida.emailsEnviados, 0);
      assert.equal(email.caixaDeSaidaSimulada().length, 2);
      const aviso = await setup.notificacaoEmpresa.findFirst({ where: { empresaId: "loja_a", lidaEm: null } });
      assert.ok(aviso?.emailEnviadoEm);
      // O aviso conta rodadas, que podem ser duas se a segunda começar durante a
      // primeira. A garantia é por destinatário: uma tentativa para cada um.
      const envios = await setup.envioNotificacao.findMany({ where: { notificacaoId: aviso.id } });
      assert.deepEqual(envios.map((e) => e.tentativas), [1, 1]);
      // Sem provedor: os avisos internos continuam; nada é enviado.
      delete process.env.PDV_EMAIL_PROVEDOR;
      assert.equal((await processarAvisos()).semProvedor, true);
      process.env.PDV_EMAIL_PROVEDOR = "simulado";
    });

    await t.test("falha de um destinatário: só ele recebe a nova tentativa", async () => {
      const [dono, financeiro] = ["dono.a@example.com", "financeiro@loja-a.example.com"];
      const aviso = await setup.notificacaoEmpresa.create({
        data: { empresaId: "loja_a", tipo: "TESTE", chave: "teste:parcial", titulo: "Teste", mensagem: "Teste" },
      });
      const envios = () =>
        setup.envioNotificacao.findMany({ where: { notificacaoId: aviso.id }, orderBy: { destinatario: "asc" } });
      email.limparCaixaDeSaidaSimulada();
      email.simularFalhaPara(financeiro);
      const primeira = await processarAvisos();
      assert.deepEqual([primeira.emailsEnviados, primeira.falhas], [1, 1]);
      assert.deepEqual((await envios()).map((e) => [e.destinatario, e.tentativas, Boolean(e.enviadoEm), e.ultimoErro]), [
        [dono, 1, true, null],
        [financeiro, 1, false, "FALHA_PROVEDOR"],
      ]);
      assert.equal((await setup.notificacaoEmpresa.findUniqueOrThrow({ where: { id: aviso.id } })).emailEnviadoEm, null);
      // Outro processo está enviando agora: a rodada não duplica nem conclui.
      email.simularFalhaPara();
      const [, pendente] = await envios();
      await setup.envioNotificacao.update({ where: { id: pendente.id }, data: { reservadoAte: new Date(Date.now() + 60_000) } });
      assert.equal((await processarAvisos()).emailsEnviados, 0);
      // Essa rodada é contada no aviso, mas não no destinatário.
      const doAviso = await setup.notificacaoEmpresa.findUniqueOrThrow({ where: { id: aviso.id } });
      assert.deepEqual([doAviso.emailTentativas, (await envios()).map((e) => e.tentativas)], [2, [1, 1]]);
      // O processo caiu e a reserva venceu: o envio é retomado, com a mesma chave.
      await setup.envioNotificacao.update({ where: { id: pendente.id }, data: { reservadoAte: new Date(Date.now() - 1) } });
      const [x, y] = await Promise.all([processarAvisos(), processarAvisos()]);
      assert.equal(x.emailsEnviados + y.emailsEnviados, 1);
      const enviados = email.caixaDeSaidaSimulada();
      assert.deepEqual(enviados.map((m) => m.para), [dono, financeiro], "quem já recebeu não recebe de novo");
      assert.equal(enviados[1].chaveIdempotencia, `aviso-${pendente.id}`);
      assert.ok((await setup.notificacaoEmpresa.findUniqueOrThrow({ where: { id: aviso.id } })).emailEnviadoEm);
      assert.equal((await processarAvisos()).emailsEnviados, 0);
    });

    await t.test("regra de cobrança salva por outro processo vale na consulta seguinte", async () => {
      const { lerConfigLicenca } = await import("../../src/lib/plataforma/configuracao");
      const antes = await lerConfigLicenca();
      // Gravação direta no banco: é o que este processo enxerga quando outra instância salva.
      await setup.configuracaoPlataforma.update({ where: { id: "global" }, data: { toleranciaDias: antes.toleranciaDias + 1 } });
      assert.equal((await lerConfigLicenca()).toleranciaDias, antes.toleranciaDias + 1);
      await setup.configuracaoPlataforma.update({ where: { id: "global" }, data: { toleranciaDias: antes.toleranciaDias } });
    });
  } finally {
    await setup.$disconnect();
    await coreDb.$disconnect();
    await banco.remover();
  }
});
