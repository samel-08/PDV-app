/**
 * Verificação em duas etapas do Super Admin: vetores da RFC 6238 e o fluxo
 * completo pelas rotas reais num banco descartável (SQLite, ou PostgreSQL real
 * com npm run test:postgres).
 */
import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { criarBancoTeste } from "../helpers/banco-teste";

const ORIGIN = "http://pdv.teste";
process.env.PDV_SESSION_SECRET = randomBytes(32).toString("hex");
process.env.PDV_CHAVE_DADOS = randomBytes(32).toString("hex");
process.env.PDV_ADMIN_2FA_OBRIGATORIO = "true";
process.env.APP_ORIGIN = ORIGIN;
process.env.PDV_COOKIE_SECURE = "false";
const SENHA = "Somente-teste-123!A";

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
  const match = (response.headers.get("set-cookie") ?? "").match(new RegExp(`${nome}=([^;]+)`));
  return match?.[1] ? `${nome}=${match[1]}` : null;
}
function deBase32(texto: string) {
  const alfabeto = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let valor = 0;
  const bytes: number[] = [];
  for (const letra of texto) {
    valor = (valor << 5) | alfabeto.indexOf(letra);
    bits += 5;
    if (bits >= 8) {
      bytes.push((valor >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

test("TOTP: vetores da RFC 6238 (SHA-1) e Base32 da RFC 4648", async () => {
  const { base32, codigoTotp, passoDe, passoDoCodigo } = await import("../../src/lib/plataforma/totp");
  const segredo = Buffer.from("12345678901234567890", "ascii");
  assert.equal(base32(segredo), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.deepEqual(deBase32(base32(segredo)), segredo);
  const vetores: [number, string][] = [
    [59, "94287082"],
    [1111111109, "07081804"],
    [1111111111, "14050471"],
    [1234567890, "89005924"],
    [2000000000, "69279037"],
    [20000000000, "65353130"],
  ];
  for (const [segundos, esperado] of vetores) {
    assert.equal(codigoTotp(segredo, passoDe(segundos * 1000), 8), esperado, `T=${segundos}`);
    assert.equal(codigoTotp(segredo, passoDe(segundos * 1000)), esperado.slice(-6));
  }
  // Janela de um passo para cada lado; fora dela, recusado.
  const agora = 1_800_000_000_000;
  const passo = passoDe(agora);
  assert.equal(passoDoCodigo(segredo, codigoTotp(segredo, passo - 1), agora), passo - 1);
  assert.equal(passoDoCodigo(segredo, codigoTotp(segredo, passo + 1), agora), passo + 1);
  assert.equal(passoDoCodigo(segredo, codigoTotp(segredo, passo + 2), agora), null);
  assert.equal(passoDoCodigo(segredo, "12345", agora), null);
  assert.equal(passoDoCodigo(segredo, "abcdef", agora), null);
});

test("segundo fator do painel: obrigatório, cifrado, sem reuso e com recuperação", async (t) => {
  const banco = await criarBancoTeste("doisfatores");
  process.env.DATABASE_URL = banco.url;
  const setup = new PrismaClient({ datasources: { db: { url: banco.url } } });
  const { provisionSuperAdmin } = await import("../../scripts/provision");
  const { coreDb } = await import("../../src/lib/db-core");
  const fator = await import("../../src/lib/plataforma/segundo-fator");
  const rotas = {
    login: await import("../../src/app/api/admin/auth/login/route"),
    segundaEtapa: await import("../../src/app/api/admin/auth/segundo-fator/route"),
    me: await import("../../src/app/api/admin/auth/me/route"),
    empresas: await import("../../src/app/api/admin/empresas/route"),
    estado: await import("../../src/app/api/admin/seguranca/2fa/route"),
    iniciar: await import("../../src/app/api/admin/seguranca/2fa/iniciar/route"),
    ativar: await import("../../src/app/api/admin/seguranca/2fa/ativar/route"),
  };
  try {
    await banco.preparar(setup);
    const root = await provisionSuperAdmin(setup, { nome: "Plataforma", email: "root@example.com", password: SENHA });
    const entrar = () =>
      rotas.login.POST(pedido("/api/admin/auth/login", { method: "POST", body: { email: "root@example.com", senha: SENHA } }));
    const segundaEtapa = (cookie: string | null, body: unknown) =>
      rotas.segundaEtapa.POST(pedido("/api/admin/auth/segundo-fator", { method: "POST", cookie: cookie ?? undefined, body }));
    let segredo = Buffer.alloc(0);
    let painel = "";
    let codigos: string[] = [];
    let passoAtivacao = 0;

    await t.test("obrigatória: sem ativar, o painel só abre a tela de segurança", async () => {
      const r = await entrar();
      assert.equal(r.status, 200);
      painel = cookieDe(r, "pdv_admin_session") ?? "";
      assert.ok(painel);
      const bloqueado = await rotas.empresas.GET(pedido("/api/admin/empresas", { cookie: painel }));
      assert.equal(bloqueado.status, 403);
      assert.equal((await bloqueado.json()).codigo, "SEGUNDO_FATOR_PENDENTE");
      const me = await (await rotas.me.GET(pedido("/api/admin/auth/me", { cookie: painel }))).json();
      assert.deepEqual(me.segundoFator, { ativo: false, obrigatorio: true });
      const estado = await (await rotas.estado.GET(pedido("/api/admin/seguranca/2fa", { cookie: painel }))).json();
      assert.deepEqual([estado.ativo, estado.disponivel], [false, true]);
    });

    await t.test("ativação: segredo cifrado, códigos de recuperação em HMAC e outras sessões encerradas", async () => {
      const outra = cookieDe(await entrar(), "pdv_admin_session") ?? "";
      const inicio = await rotas.iniciar.POST(pedido("/api/admin/seguranca/2fa/iniciar", { method: "POST", cookie: painel }));
      assert.equal(inicio.status, 200);
      const { segredo: chave, uri } = await inicio.json();
      assert.match(chave, /^[A-Z2-7]{32}$/);
      assert.match(uri, /^otpauth:\/\/totp\/PDV%20Com%C3%A9rcio%3Aroot%40example\.com\?secret=[A-Z2-7]{32}&issuer=/);
      segredo = deBase32(chave);
      const registro = await setup.segundoFatorAdmin.findUniqueOrThrow({ where: { usuarioId: root.usuarioId } });
      assert.equal(registro.ativadoEm, null);
      assert.ok(!registro.segredoCifrado.includes(chave));
      assert.ok(!registro.segredoCifrado.includes(segredo.toString("base64url")));
      assert.match(registro.segredoCifrado, /^v1:/);
      const errado = await rotas.ativar.POST(pedido("/api/admin/seguranca/2fa/ativar", { method: "POST", cookie: painel, body: { codigo: "000000" } }));
      assert.equal(errado.status, 400);
      passoAtivacao = fator.passoDe(Date.now());
      const ativado = await rotas.ativar.POST(
        pedido("/api/admin/seguranca/2fa/ativar", { method: "POST", cookie: painel, body: { codigo: fator.codigoTotp(segredo, passoAtivacao) } }),
      );
      assert.equal(ativado.status, 200);
      codigos = (await ativado.json()).codigosRecuperacao;
      assert.equal(codigos.length, 10);
      assert.ok(codigos.every((c) => /^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/.test(c)));
      const hashes = await setup.codigoRecuperacaoAdmin.findMany({ where: { usuarioId: root.usuarioId } });
      assert.equal(hashes.length, 10);
      assert.ok(hashes.every((h) => /^[a-f0-9]{64}$/.test(h.codigoHash) && !codigos.some((c) => h.codigoHash.includes(c))));
      assert.equal((await rotas.me.GET(pedido("/api/admin/auth/me", { cookie: outra }))).status, 401, "outra sessão encerrada");
      assert.equal((await rotas.empresas.GET(pedido("/api/admin/empresas", { cookie: painel }))).status, 200);
      assert.ok(await setup.auditLog.findFirst({ where: { acao: "ADMIN_2FA_ATIVADO", usuarioId: root.usuarioId } }));
    });

    await t.test("login em duas etapas: senha não abre o painel; código não vale duas vezes", async () => {
      const r = await entrar();
      assert.equal(r.status, 200);
      assert.deepEqual(await r.json(), { segundoFator: true });
      assert.equal(cookieDe(r, "pdv_admin_session"), null, "a senha sozinha não abre sessão");
      const pendente = cookieDe(r, "pdv_admin_2fa");
      assert.ok(pendente);
      assert.match(r.headers.get("set-cookie") ?? "", /Path=\/api\/admin\/auth/i);
      // O cookie intermediário não abre o painel, e a sessão do painel não substitui a etapa.
      assert.equal((await rotas.empresas.GET(pedido("/api/admin/empresas", { cookie: pendente.replace("pdv_admin_2fa", "pdv_admin_session") }))).status, 401);
      assert.equal((await segundaEtapa(painel.replace("pdv_admin_session", "pdv_admin_2fa"), { codigo: "123456" })).status, 401);
      assert.equal((await segundaEtapa(null, { codigo: "123456" })).status, 401);
      // O código usado na ativação (mesmo passo) não serve de novo.
      assert.equal((await segundaEtapa(pendente, { codigo: fator.codigoTotp(segredo, passoAtivacao) })).status, 401);
      const proximo = fator.codigoTotp(segredo, fator.passoDe(Date.now()) + 1);
      const ok = await segundaEtapa(pendente, { codigo: proximo });
      assert.equal(ok.status, 200);
      assert.equal((await ok.json()).metodo, "TOTP");
      const sessao = cookieDe(ok, "pdv_admin_session");
      assert.ok(sessao);
      assert.equal((await rotas.empresas.GET(pedido("/api/admin/empresas", { cookie: sessao }))).status, 200);
      const pendente2 = cookieDe(await entrar(), "pdv_admin_2fa");
      assert.equal((await segundaEtapa(pendente2, { codigo: proximo })).status, 401, "reuso recusado");
      const login = await setup.auditLog.findFirst({ where: { acao: "ADMIN_LOGIN" }, orderBy: { createdAt: "desc" } });
      assert.equal(JSON.parse(login?.detalhes ?? "{}").segundoFator, "TOTP");
    });

    await t.test("código de recuperação vale uma vez; limite de tentativas", async () => {
      const pendente = cookieDe(await entrar(), "pdv_admin_2fa");
      const ok = await segundaEtapa(pendente, { codigoRecuperacao: codigos[0].toLowerCase().replace("-", " ") });
      assert.equal(ok.status, 200);
      assert.deepEqual(await ok.json(), { ok: true, metodo: "RECUPERACAO", codigosRestantes: 9 });
      const outra = cookieDe(await entrar(), "pdv_admin_2fa");
      assert.equal((await segundaEtapa(outra, { codigoRecuperacao: codigos[0] })).status, 401);
      for (let i = 0; i < 4; i++) assert.equal((await segundaEtapa(outra, { codigo: "000000" })).status, 401);
      const bloqueado = await segundaEtapa(outra, { codigo: fator.codigoTotp(segredo, fator.passoDe(Date.now())) });
      assert.equal(bloqueado.status, 429, "6ª tentativa em 15 minutos");
      await setup.loginThrottle.deleteMany({});
    });

    await t.test("novos códigos e desativação exigem segundo fator; reset no terminal remove tudo", async () => {
      const admin = { usuarioId: root.usuarioId, papel: "SUPER_ADMIN" as const, email: "root@example.com", sessaoId: "teste" };
      const futuro = Date.now() + 10 * 30_000;
      const passo = fator.passoDe(futuro);
      await assert.rejects(fator.regenerarCodigos(admin, "000000", futuro), /Código inválido/);
      const novos = await fator.regenerarCodigos(admin, fator.codigoTotp(segredo, passo), futuro);
      assert.equal(novos.codigosRecuperacao.length, 10);
      assert.equal((await fator.estadoSegundoFator(root.usuarioId)).codigosRestantes, 10);
      await assert.rejects(
        fator.desativarSegundoFator(admin, { senha: "senha-errada-123", codigo: fator.codigoTotp(segredo, passo + 1) }, futuro + 30_000),
        /Senha incorreta/,
      );
      // Segredo cifrado copiado para outra conta não é legível (id do usuário como dado associado).
      const registro = await setup.segundoFatorAdmin.findUniqueOrThrow({ where: { usuarioId: root.usuarioId } });
      const outro = await provisionSuperAdmin(setup, { nome: "Outro", email: "outro@example.com", password: SENHA });
      await setup.segundoFatorAdmin.create({
        data: { usuarioId: outro.usuarioId, segredoCifrado: registro.segredoCifrado, ativadoEm: new Date() },
      });
      await assert.rejects(
        fator.conferirSegundoFator(outro.usuarioId, { codigo: fator.codigoTotp(segredo, passo + 2) }, futuro + 60_000),
        /Não foi possível ler/,
      );
      // A senha da desativação tem limite (a 1ª tentativa errada foi acima).
      for (let i = 0; i < 4; i++)
        await assert.rejects(
          fator.desativarSegundoFator(admin, { senha: "senha-errada-123", codigo: "000000" }, futuro + 60_000),
          /Senha incorreta/,
        );
      await assert.rejects(
        fator.desativarSegundoFator(admin, { senha: SENHA, codigo: fator.codigoTotp(segredo, passo + 2) }, futuro + 60_000),
        /Muitas tentativas/,
      );
      await setup.loginThrottle.deleteMany({});
      const desativado = await fator.desativarSegundoFator(
        admin,
        { senha: SENHA, codigo: fator.codigoTotp(segredo, passo + 2) },
        futuro + 60_000,
      );
      assert.deepEqual([desativado.ativo, desativado.codigosRestantes], [false, 0]);
      assert.equal(await setup.codigoRecuperacaoAdmin.count({ where: { usuarioId: root.usuarioId } }), 0);
      assert.ok(await setup.auditLog.findFirst({ where: { acao: "ADMIN_2FA_DESATIVADO", usuarioId: root.usuarioId } }));
      // Reset pelo terminal também remove um cadastro ativo e seus códigos.
      await setup.segundoFatorAdmin.create({
        data: { usuarioId: root.usuarioId, segredoCifrado: registro.segredoCifrado, ativadoEm: new Date() },
      });
      await setup.codigoRecuperacaoAdmin.create({ data: { usuarioId: root.usuarioId, codigoHash: "f".repeat(64) } });
      await provisionSuperAdmin(setup, { nome: "Plataforma", email: "root@example.com", password: "Senha-nova-do-root-123", resetExisting: true });
      assert.equal(await setup.segundoFatorAdmin.count({ where: { usuarioId: root.usuarioId } }), 0);
      assert.equal(await setup.codigoRecuperacaoAdmin.count({ where: { usuarioId: root.usuarioId } }), 0);
      const r = await rotas.login.POST(
        pedido("/api/admin/auth/login", { method: "POST", body: { email: "root@example.com", senha: "Senha-nova-do-root-123" } }),
      );
      assert.ok(cookieDe(r, "pdv_admin_session"), "volta a entrar só com a senha e cadastra de novo");
    });
  } finally {
    await setup.$disconnect();
    await coreDb.$disconnect();
    await banco.remover();
  }
});
