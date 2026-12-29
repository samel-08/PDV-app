/**
 * Regras de recuperação de senha entre loja, plataforma e a própria pessoa:
 * o que um administrador de loja nunca alcança, o que as respostas nunca
 * revelam e o que o terminal nunca cria nem altera. Roda nos dois bancos.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { criarBancoTeste } from "../helpers/banco-teste";

const ORIGIN = "http://pdv.teste";
process.env.PDV_SESSION_SECRET = randomBytes(32).toString("hex");
process.env.APP_ORIGIN = ORIGIN;
process.env.PDV_COOKIE_SECURE = "false";
process.env.PDV_EMAIL_PROVEDOR = "simulado";
process.env.PDV_EMAIL_SIMULADO_ARQUIVO = "false";
delete process.env.PDV_LICENCA_OBRIGATORIA;
delete process.env.PDV_PROXIES_CONFIAVEIS;
const SENHA = "Somente-teste-123!A";
const DIA = 86_400_000;
const sha256 = (valor: string) => createHash("sha256").update(valor).digest("hex");
const tokenDe = (texto: string) => texto.match(/#token=([A-Za-z0-9_-]{43})/)?.[1] ?? "";
const params = (id: string) => ({ params: Promise.resolve({ id }) });

function pedido(path: string, method = "GET", body?: unknown, cookie?: string) {
  return new Request(ORIGIN + path, {
    method,
    headers: { origin: ORIGIN, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function ate(condicao: () => boolean, prazoMs = 10_000) {
  const fim = Date.now() + prazoMs;
  while (!condicao()) {
    assert.ok(Date.now() < fim, "prazo esgotado");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test("recuperação de senha: limites da loja, da plataforma e do terminal", async (t) => {
  const banco = await criarBancoTeste("recuperacao");
  process.env.DATABASE_URL = banco.url;
  const db = new PrismaClient({ datasources: { db: { url: banco.url } } });
  const { provision, provisionSuperAdmin } = await import("../../scripts/provision");
  const { coreDb } = await import("../../src/lib/db-core");
  const email = await import("../../src/lib/email");
  const { codigoDeLogin } = await import("../../src/lib/plataforma/login-loja");
  const { contaParaRecuperacao, emitirLinkPeloTerminal } = await import("../../src/lib/plataforma/senha-tokens");
  const rotas = {
    login: (await import("../../src/app/api/auth/login/route")).POST,
    lista: await import("../../src/app/api/funcionarios/route"),
    item: (await import("../../src/app/api/funcionarios/[id]/route")).PATCH,
    bloquear: (await import("../../src/app/api/funcionarios/[id]/bloquear/route")).POST,
    linkSenha: (await import("../../src/app/api/funcionarios/[id]/link-senha/route")).POST,
    solicitar: (await import("../../src/app/api/auth/senha/solicitar/route")).POST,
    validar: (await import("../../src/app/api/auth/senha/validar/route")).POST,
    redefinir: (await import("../../src/app/api/auth/senha/redefinir/route")).POST,
    trocar: (await import("../../src/app/api/conta/senha/route")).POST,
  };
  const entrar = (usuario: string, senha = SENHA) => rotas.login(pedido("/api/auth/login", "POST", { usuario, senha }));
  const sessao = async (usuario: string, senha = SENHA) => {
    const r = await entrar(usuario, senha);
    assert.equal(r.status, 200, `login de ${usuario}`);
    return `pdv_session=${/pdv_session=([^;]*)/.exec(r.headers.get("set-cookie") ?? "")?.[1]}`;
  };
  const listar = async (cookie: string) =>
    ((await (await rotas.lista.GET(pedido("/api/funcionarios", "GET", undefined, cookie))).json()) as {
      funcionarios: { id: string; login: string; linkPendente: { expirado: boolean } | null }[];
    }).funcionarios;
  const criar = async (cookie: string, login: string, cargo: string) => {
    const r = await rotas.lista.POST(pedido("/api/funcionarios", "POST", { nome: login, login, cargo }, cookie));
    const corpo = await r.json();
    assert.equal(r.status, 201, JSON.stringify(corpo));
    return { id: corpo.funcionario.id as string, login: corpo.funcionario.login as string, token: tokenDe(corpo.link.caminho) };
  };
  const linkSenha = (cookie: string, id: string) =>
    rotas.linkSenha(pedido(`/api/funcionarios/${id}/link-senha`, "POST", undefined, cookie), params(id));
  const valido = async (token: string) =>
    (await (await rotas.validar(pedido("/api/auth/senha/validar", "POST", { token }))).json()).valido as boolean;
  const redefinir = (token: string, senha: string) =>
    rotas.redefinir(pedido("/api/auth/senha/redefinir", "POST", { token, senha }));
  /** Tudo o que uma recusa não pode mudar. */
  const retrato = async () =>
    JSON.stringify([
      await db.empresa.findMany({ orderBy: { id: "asc" }, select: { id: true, nome: true } }),
      await db.usuario.findMany({ orderBy: { id: "asc" }, select: { id: true, nome: true, status: true, roleGlobal: true, senhaHash: true } }),
      await db.usuarioEmpresa.findMany({ orderBy: { id: "asc" }, select: { id: true, cargo: true, ativo: true } }),
      await db.tokenRedefinicaoSenha.findMany({ orderBy: { id: "asc" }, select: { id: true, expiraEm: true, usadoEm: true } }),
      await db.auditLog.count(),
    ]);

  try {
    await banco.preparar(db);
    await provision(db, { empresaId: "loja_a", empresaNome: "Loja A", nome: "Dono A", email: "dono.a@example.com", password: SENHA });
    await provision(db, { empresaId: "loja_b", empresaNome: "Loja B", nome: "Dono B", email: "dono.b@example.com", password: SENHA });
    await provision(db, { empresaId: "loja_a", nome: "Caixa A", email: "caixa.a@example.com", password: SENHA, cargo: "CAIXA" });
    await provisionSuperAdmin(db, { nome: "Painel", email: "root@example.com", password: SENHA });
    // Pessoa com acesso às duas lojas: só existe em bases antigas ou por ajuste manual.
    const { senhaHash } = await db.usuario.findUniqueOrThrow({ where: { email: "caixa.a@example.com" } });
    const duas = await db.usuario.create({
      data: {
        nome: "Duas Lojas",
        email: "duas@example.com",
        senhaHash,
        empresas: { create: [{ empresaId: "loja_a", cargo: "GERENTE" }, { empresaId: "loja_b", cargo: "CAIXA" }] },
      },
    });
    const admA = await sessao("dono.a@example.com");
    const admB = await sessao("dono.b@example.com");
    const idNaLista = async (cookie: string, login: string) => (await listar(cookie)).find((f) => f.login === login)!.id;

    await t.test("link guardado por um administrador deixa de valer quando ele é bloqueado ou rebaixado", async () => {
      const socio = await criar(admA, "socio", "ADMINISTRADOR");
      for (const saida of ["bloqueio", "rebaixamento"] as const) {
        const ex = await criar(admA, `ex-${saida}`, "ADMINISTRADOR");
        assert.equal((await redefinir(ex.token, SENHA)).status, 200);
        const guardado = tokenDe((await (await linkSenha(await sessao(ex.login), socio.id)).json()).link.caminho);
        const deOutro = await criar(admA, `caixa-${saida}`, "CAIXA");
        assert.equal(await valido(guardado), true);
        const r =
          saida === "bloqueio"
            ? await rotas.bloquear(pedido(`/api/funcionarios/${ex.id}/bloquear`, "POST", undefined, admA), params(ex.id))
            : await rotas.item(pedido(`/api/funcionarios/${ex.id}`, "PATCH", { cargo: "CAIXA" }, admA), params(ex.id));
        assert.equal(r.status, 200);
        assert.equal(await valido(guardado), false, saida);
        assert.equal((await redefinir(guardado, "Senha-do-ex-admin-1")).status, 410, saida);
        assert.equal((await listar(admA)).find((f) => f.id === socio.id)?.linkPendente?.expirado, true);
        assert.equal(await valido(deOutro.token), true, "links de outros administradores continuam");
      }
      // Quem gerou é conferido no uso: vale também para bloqueio feito direto na conta.
      const ex = await criar(admA, "ex-conta", "ADMINISTRADOR");
      assert.equal((await redefinir(ex.token, SENHA)).status, 200);
      const guardado = tokenDe((await (await linkSenha(await sessao(ex.login), socio.id)).json()).link.caminho);
      await db.usuario.update({ where: { email: ex.login }, data: { status: "BLOQUEADO" } });
      assert.equal((await redefinir(guardado, "Senha-do-ex-admin-1")).status, 410);
      // E um autor que só administra outra loja não alcança o login desta.
      await db.usuario.update({ where: { email: ex.login }, data: { status: "ATIVO" } });
      assert.equal(await valido(guardado), true);
      const donoB = await db.usuario.findUniqueOrThrow({ where: { email: "dono.b@example.com" } });
      await db.tokenRedefinicaoSenha.updateMany({ where: { tokenHash: sha256(guardado) }, data: { criadoPor: donoB.id } });
      assert.equal(await valido(guardado), false);
    });

    await t.test("link de conta pessoal que uma versão antiga mostrou ao administrador não vale mais", async () => {
      const dono = await db.usuario.findUniqueOrThrow({ where: { email: "dono.a@example.com" } });
      const [antigo, porEmail] = ["a", "b"].map((c) => c.repeat(43));
      const gravar = (token: string, criadoPor: string | null) =>
        db.tokenRedefinicaoSenha.create({
          data: { usuarioId: duas.id, tokenHash: sha256(token), criadoPor, expiraEm: new Date(Date.now() + DIA) },
        });
      await gravar(antigo, dono.id);
      await gravar(porEmail, null);
      const antes = await retrato();
      assert.equal(await valido(antigo), false);
      assert.equal((await redefinir(antigo, "Senha-do-administrador-1")).status, 410);
      assert.equal(await retrato(), antes, "a recusa não troca a senha");
      assert.equal(await valido(porEmail), true, "o link enviado à própria pessoa continua valendo");
      await db.tokenRedefinicaoSenha.deleteMany({ where: { usuarioId: duas.id } });
    });

    await t.test("nem quem administra as duas lojas vê numa o link gerado na outra", async () => {
      const donoB = await db.usuario.findUniqueOrThrow({ where: { email: "dono.b@example.com" } });
      const comum = await db.usuarioEmpresa.create({ data: { usuarioId: donoB.id, empresaId: "loja_a", cargo: "ADMINISTRADOR" } });
      email.limparCaixaDeSaidaSimulada();
      const r = await linkSenha(admB, await idNaLista(admB, "duas@example.com"));
      assert.equal(r.status, 200);
      const corpo = await r.text();
      assert.deepEqual(email.caixaDeSaidaSimulada().map((m) => m.para), ["duas@example.com"]);
      assert.equal(corpo.includes(tokenDe(email.caixaDeSaidaSimulada()[0].texto)), false);
      for (const adm of [admA, admB])
        assert.equal((await listar(adm)).find((f) => f.login === "duas@example.com")?.linkPendente, null);
      await db.usuarioEmpresa.delete({ where: { id: comum.id } });
    });

    await t.test("bloquear numa loja não cancela o link que a pessoa recebeu nem o acesso à outra", async () => {
      const token = "c".repeat(43);
      await db.tokenRedefinicaoSenha.deleteMany({ where: { usuarioId: duas.id } });
      await db.tokenRedefinicaoSenha.create({
        data: { usuarioId: duas.id, tokenHash: sha256(token), criadoPor: null, expiraEm: new Date(Date.now() + DIA) },
      });
      const vinculoId = await idNaLista(admA, "duas@example.com");
      const r = await rotas.bloquear(pedido(`/api/funcionarios/${vinculoId}/bloquear`, "POST", undefined, admA), params(vinculoId));
      assert.equal(r.status, 200);
      assert.equal(await valido(token), true);
      assert.equal((await db.usuarioEmpresa.findFirstOrThrow({ where: { usuarioId: duas.id, empresaId: "loja_b" } })).ativo, true);
      await db.usuarioEmpresa.update({ where: { id: vinculoId }, data: { ativo: true } });
    });

    await t.test("pedidos repetidos de link são limitados por loja, sem sinal na outra", async () => {
      const [naA, naB] = [await idNaLista(admA, "duas@example.com"), await idNaLista(admB, "duas@example.com")];
      const status: number[] = [];
      for (let i = 0; i < 11; i++) status.push((await linkSenha(admA, naA)).status);
      assert.deepEqual(status, [...Array(10).fill(200), 429]);
      assert.equal((await linkSenha(admB, naB)).status, 200, "a loja B não percebe os pedidos da loja A");
      // Pedidos de outra loja com o id deste vínculo não gastam o limite dele.
      const daB = await criar(admB, "caixa-b", "CAIXA");
      for (let i = 0; i < 11; i++) assert.notEqual((await linkSenha(admA, daB.id)).status, 200);
      assert.equal((await linkSenha(admB, daB.id)).status, 200);
    });

    await t.test("login com mais de um acesso é recusado como qualquer outro, com a senha certa ou não", async () => {
      const respostas = [
        await entrar("duas@example.com"),
        await entrar("duas@example.com", "senha-errada-123"),
        await entrar("ninguem@example.com"),
      ];
      for (const r of respostas) assert.equal(r.headers.get("set-cookie"), null);
      const vistas = await Promise.all(respostas.map(async (r) => [r.status, await r.text()]));
      assert.equal(vistas[0][0], 401);
      assert.deepEqual([vistas[1], vistas[2]], [vistas[0], vistas[0]]);
    });

    await t.test("esqueci minha senha responde sem esperar a consulta da conta", async () => {
      email.limparCaixaDeSaidaSimulada();
      // Banco lento em tudo o que depende da conta: consultá-la e gravar o link.
      const cliente = coreDb as unknown as { usuario: object; $transaction: unknown };
      const original = { usuario: cliente.usuario, $transaction: cliente.$transaction };
      const lento = (funcao: unknown, dono: unknown) => async (...args: unknown[]) => {
        await new Promise((resolve) => setTimeout(resolve, 3_000));
        return (funcao as (...a: unknown[]) => unknown).apply(dono, args);
      };
      let consultas = 0;
      cliente.$transaction = lento(original.$transaction, coreDb);
      cliente.usuario = new Proxy(original.usuario, {
        get: (alvo, campo) => {
          const funcao = Reflect.get(alvo, campo);
          if (campo !== "findUnique") return funcao;
          consultas++;
          return lento(funcao, alvo);
        },
      });
      try {
        const medir = async (login: string) => {
          const inicio = Date.now();
          const r = await rotas.solicitar(pedido("/api/auth/senha/solicitar", "POST", { login }));
          return { status: r.status, corpo: await r.text(), ms: Date.now() - inicio };
        };
        const existe = await medir("caixa.a@example.com");
        const naoExiste = await medir("ninguem@example.com");
        assert.deepEqual([existe.status, existe.corpo], [naoExiste.status, naoExiste.corpo]);
        for (const r of [existe, naoExiste]) assert.ok(r.ms < 2_500, `a resposta esperou a conta: ${r.ms}ms`);
        await ate(() => consultas === 2 && email.caixaDeSaidaSimulada().length === 1);
        assert.equal(email.caixaDeSaidaSimulada()[0].para, "caixa.a@example.com");
      } finally {
        Object.assign(cliente, original);
      }
    });

    await t.test("terminal: confere sem gravar, recusa a conta errada e audita quem emitiu", async () => {
      const conta = await contaParaRecuperacao(" DUAS@example.com ");
      assert.deepEqual(
        [conta.id, conta.nome, conta.impedimento, conta.empresas.map((e) => [e.id, e.cargo, e.ativa])],
        [duas.id, "Duas Lojas", null, [["loja_a", "GERENTE", true], ["loja_b", "CAIXA", true]]],
      );
      const certo = { login: "duas@example.com", conta: duas.id, responsavel: "Suporte", motivo: "Chamado 42" };
      const caixa = await db.usuario.findUniqueOrThrow({ where: { email: "caixa.a@example.com" } });
      const root = await db.usuario.findUniqueOrThrow({ where: { email: "root@example.com" } });
      const bloqueada = await db.usuario.create({
        data: { nome: "Bloqueada", email: "bloqueada@example.com", senhaHash, status: "BLOQUEADO", empresas: { create: { empresaId: "loja_a", cargo: "CAIXA" } } },
      });
      const semAcesso = await db.usuario.create({
        data: { nome: "Sem acesso", email: "sem.acesso@example.com", senhaHash, empresas: { create: { empresaId: "loja_a", cargo: "CAIXA", ativo: false } } },
      });
      const antes = await retrato();
      for (const [troca, base, erro] of [
        [{ login: "dua@example.com" }, ORIGIN, /Nenhuma conta com este login/],
        [{ conta: caixa.id }, ORIGIN, /não é o da conta deste login/],
        [{ login: "caixa.a@example.com" }, ORIGIN, /não é o da conta deste login/],
        [{ responsavel: " " }, ORIGIN, /--responsavel e --motivo/],
        [{ motivo: "" }, ORIGIN, /--responsavel e --motivo/],
        [{ motivo: "x".repeat(201) }, ORIGIN, /200 caracteres/],
        [{}, null, /APP_ORIGIN/],
        [{}, "app.exemplo.com", /APP_ORIGIN/],
        [{ login: root.email, conta: root.id }, ORIGIN, /painel da plataforma/],
        [{ login: bloqueada.email, conta: bloqueada.id }, ORIGIN, /Conta bloqueada/],
        [{ login: semAcesso.email, conta: semAcesso.id }, ORIGIN, /não tem acesso ativo/],
      ] as const)
        await assert.rejects(emitirLinkPeloTerminal({ ...certo, ...troca }, base), erro);
      await assert.rejects(contaParaRecuperacao("ninguem@example.com"), /Nenhuma conta/);
      assert.equal(await retrato(), antes, "nenhuma recusa cria ou altera algo");

      const primeiro = tokenDe((await emitirLinkPeloTerminal(certo, ORIGIN)).link);
      const { link, expiraEm } = await emitirLinkPeloTerminal(certo, ORIGIN);
      assert.ok(link.startsWith(`${ORIGIN}/redefinir-senha#token=`));
      assert.ok(expiraEm.getTime() - Date.now() <= 3_600_000);
      assert.deepEqual([await valido(primeiro), await valido(tokenDe(link))], [false, true], "só o último vale");
      const registro = await db.auditLog.findFirstOrThrow({ where: { acao: "SENHA_LINK_TERMINAL" } });
      assert.deepEqual([registro.empresaId, registro.createdByRole, registro.entidadeId], [null, "SISTEMA", duas.id]);
      assert.match(registro.detalhes ?? "", /"responsavel":"Suporte","motivo":"Chamado 42"/);
      assert.equal((registro.detalhes ?? "").includes(tokenDe(link)), false);
      // As lojas não veem que a plataforma atendeu esta pessoa.
      for (const adm of [admA, admB])
        assert.equal((await listar(adm)).find((f) => f.login === "duas@example.com")?.linkPendente, null);

      for (const n of [1, 2])
        await db.sessaoUsuario.create({ data: { id: `sessao-b-${n}`, usuarioId: duas.id, empresaId: "loja_b", expiraEm: new Date(Date.now() + DIA) } });
      assert.equal((await redefinir(tokenDe(link), "Senha-escolhida-pela-pessoa")).status, 200);
      const depois = await db.usuario.findUniqueOrThrow({ where: { id: duas.id }, include: { empresas: { orderBy: { empresaId: "asc" } } } });
      assert.deepEqual(
        [depois.nome, depois.status, depois.roleGlobal, depois.empresas.map((v) => [v.empresaId, v.cargo, v.ativo])],
        ["Duas Lojas", "ATIVO", null, [["loja_a", "GERENTE", true], ["loja_b", "CAIXA", true]]],
      );
      const usos = await db.auditLog.findMany({ where: { acao: "SENHA_REDEFINIDA", entidadeId: duas.id } });
      assert.deepEqual(usos.map((u) => JSON.parse(u.detalhes ?? "{}").via), ["terminal", "terminal"]);
      // O registro de cada loja só conta as sessões dela.
      const porLoja = usos.map((u) => [u.empresaId, JSON.parse(u.detalhes ?? "{}").sessoesEncerradas]).sort();
      assert.deepEqual(porLoja, [["loja_a", 0], ["loja_b", 2]]);
      for (const uso of usos) assert.doesNotMatch(uso.detalhes ?? "", /loja_[ab]/);
    });

    await t.test("terminal: o comando mostra a conta, só emite com o código dela e falha com login errado", async () => {
      const rodar = (...args: string[]) => {
        const r = spawnSync(process.execPath, ["--import", "tsx", "scripts/senha-link.ts", ...args], {
          env: process.env,
          encoding: "utf8",
          timeout: 60_000,
        });
        return { codigo: r.status, saida: r.stdout, erro: r.stderr };
      };
      const caixa = await db.usuario.findUniqueOrThrow({ where: { email: "caixa.a@example.com" } });
      const antes = await retrato();
      const conferencia = rodar("--login", "caixa.a@example.com");
      assert.equal(conferencia.codigo, 0, conferencia.erro);
      assert.match(conferencia.saida, /Caixa A[\s\S]*Loja A \(loja_a\), CAIXA[\s\S]*Nada foi alterado/);
      assert.ok(conferencia.saida.includes(caixa.id) && !conferencia.saida.includes("token="));
      const errado = rodar("--login", "caixa.b@example.com");
      assert.equal(errado.codigo, 1);
      assert.match(errado.erro, /Nenhuma conta com este login/);
      assert.equal(await retrato(), antes);
      const emitido = rodar("--login", "caixa.a@example.com", "--conta", caixa.id, "--responsavel", "Suporte", "--motivo", "Chamado 43");
      assert.equal(emitido.codigo, 0, emitido.erro);
      assert.equal(await valido(tokenDe(emitido.saida)), true);
      // O nome vem da loja: não pode esconder nem reordenar o que o suporte confere.
      const { id } = await db.usuario.create({
        data: { nome: "Ana\u001b[8m\u202Ex", email: "ana@example.com", senhaHash, empresas: { create: { empresaId: "loja_a", cargo: "CAIXA" } } },
      });
      const disfarcada = rodar("--login", "ana@example.com");
      assert.equal(disfarcada.codigo, 0, disfarcada.erro);
      assert.match(disfarcada.saida, /Ana\?\[8m\?x/);
      assert.ok(disfarcada.saida.includes(id));
    });

    await t.test("terminal: login da loja só considera a própria loja", async () => {
      const daA = await criar(admA, "vinculo-manual", "CAIXA");
      const { id } = await db.usuario.findUniqueOrThrow({ where: { email: daA.login } });
      await db.usuarioEmpresa.create({ data: { usuarioId: id, empresaId: "loja_b", cargo: "CAIXA" } });
      const conferir = async () => {
        const conta = await contaParaRecuperacao(daA.login);
        return [conta.acessosAtivos, conta.impedimento !== null];
      };
      assert.deepEqual(await conferir(), [1, false]);
      await db.usuarioEmpresa.update({ where: { id: daA.id }, data: { ativo: false } });
      assert.deepEqual(await conferir(), [0, true], "sem a loja dele, o link não daria acesso");
    });

    await t.test("account:create em modo de redefinição não cria, não promove, não renomeia e audita", async () => {
      const base = { empresaId: "loja_a", nome: "Administrador", password: "Senha-nova-terminal-1", resetExisting: true };
      const caixa = await db.usuario.findUniqueOrThrow({ where: { email: "caixa.a@example.com" } });
      const antes = await retrato();
      for (const [entrada, erro] of [
        [{ ...base, email: "caixa.errado@example.com", cargo: "CAIXA" as const }, /Nenhuma conta com este login/],
        [{ ...base, email: "caixa.errado@example.com", empresaId: "loja_nova", empresaNome: "Nova" }, /Nenhuma conta com este login/],
        [{ ...base, email: "caixa.a@example.com" }, /O cargo atual é CAIXA/],
        [{ ...base, email: "caixa.a@example.com", empresaId: "loja_b", cargo: "CAIXA" as const }, /outra empresa/],
        [{ ...base, email: "duas@example.com", cargo: "GERENTE" as const }, /outra empresa/],
        [{ ...base, email: "root@example.com" }, /outra empresa/],
      ] as const)
        await assert.rejects(provision(db, entrada), erro);
      assert.equal(await retrato(), antes, "nenhuma recusa cria empresa, conta ou vínculo");

      await db.usuario.update({ where: { id: caixa.id }, data: { status: "BLOQUEADO" } });
      assert.equal(await db.tokenRedefinicaoSenha.count({ where: { usuarioId: caixa.id, usadoEm: null } }), 1);
      await provision(db, { ...base, email: "caixa.a@example.com", cargo: "CAIXA" });
      const depois = await db.usuario.findUniqueOrThrow({ where: { id: caixa.id }, include: { empresas: true } });
      assert.deepEqual([depois.nome, depois.status, depois.empresas.map((v) => v.cargo)], ["Caixa A", "ATIVO", ["CAIXA"]]);
      assert.equal(await db.tokenRedefinicaoSenha.count({ where: { usuarioId: caixa.id, usadoEm: null } }), 0, "links antigos deixam de valer");
      const registro = await db.auditLog.findFirstOrThrow({ where: { acao: "ACESSO_REDEFINIDO_TERMINAL" } });
      assert.deepEqual([registro.empresaId, registro.entidadeId, JSON.parse(registro.detalhes ?? "{}").reativado], ["loja_a", caixa.id, true]);
      assert.equal((await entrar("caixa.a@example.com", "Senha-nova-terminal-1")).status, 200);

      // Sem ACCOUNT_ROLE, o padrão de conta nova promoveria quem tem um cargo antigo.
      const semCargo = spawnSync(process.execPath, ["--import", "tsx", "scripts/account-create.ts"], {
        env: { ...process.env, EMPRESA_ID: "loja_a", ACCOUNT_LOGIN: "caixa.a@example.com", ACCOUNT_PASSWORD: SENHA, ACCOUNT_RESET_EXISTING: "true", ACCOUNT_ROLE: "" },
        encoding: "utf8",
        timeout: 60_000,
      });
      assert.equal(semCargo.status, 1);
      assert.match(semCargo.stderr, /Informe ACCOUNT_ROLE/);
      assert.equal((await entrar("caixa.a@example.com", "Senha-nova-terminal-1")).status, 200, "nada mudou");
    });

    await t.test("admin:create em modo de redefinição não cria outra conta e fica na auditoria", async () => {
      const base = { nome: "Painel", password: "Senha-nova-do-painel", resetExisting: true };
      const antes = await retrato();
      await assert.rejects(provisionSuperAdmin(db, { ...base, email: "rooot@example.com" }), /Nenhuma conta com este login/);
      assert.equal(await retrato(), antes);
      const root = await db.usuario.findUniqueOrThrow({ where: { email: "root@example.com" } });
      await provisionSuperAdmin(db, { ...base, email: root.email });
      const registros = await db.auditLog.findMany({ where: { acao: "ADMIN_REDEFINIDO_TERMINAL" } });
      assert.deepEqual(registros.map((r) => [r.empresaId, r.createdByRole, r.entidadeId]), [[null, "SISTEMA", root.id]]);
    });

    await t.test("trocar a própria senha encerra tudo, mas a auditoria da loja conta só as sessões dela", async () => {
      const cookie = await sessao("caixa.a@example.com", "Senha-nova-terminal-1");
      const { id } = await db.usuario.findUniqueOrThrow({ where: { email: "caixa.a@example.com" } });
      await db.usuarioEmpresa.create({ data: { usuarioId: id, empresaId: "loja_b", cargo: "CAIXA" } });
      await db.sessaoUsuario.create({ data: { id: "na-loja-b", usuarioId: id, empresaId: "loja_b", expiraEm: new Date(Date.now() + DIA) } });
      const naLojaA = await db.sessaoUsuario.count({ where: { usuarioId: id, empresaId: "loja_a", revogadaEm: null } });
      const r = await rotas.trocar(pedido("/api/conta/senha", "POST", { senhaAtual: "Senha-nova-terminal-1", novaSenha: SENHA }, cookie));
      assert.equal(r.status, 200);
      const registro = await db.auditLog.findFirstOrThrow({ where: { acao: "SENHA_ALTERADA", usuarioId: id } });
      assert.deepEqual([registro.empresaId, JSON.parse(registro.detalhes ?? "{}").outrasSessoesEncerradas], ["loja_a", naLojaA - 1]);
      assert.equal(await db.sessaoUsuario.count({ where: { usuarioId: id, revogadaEm: null } }), 1, "a da outra empresa também acaba");
    });
  } finally {
    await db.$disconnect();
    await coreDb.$disconnect();
    await banco.remover();
  }
});
