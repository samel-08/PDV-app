/**
 * Gestão de funcionários e recuperação de senha pelas rotas reais, num banco
 * descartável (SQLite, ou PostgreSQL real com npm run test:postgres): cargos,
 * isolamento entre empresas, revogação de sessões, links de uso único e
 * respostas que não revelam se uma conta existe.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomBytes } from "node:crypto";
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
delete process.env.PDV_PROXIES_CONFIAVEIS;
const SENHA = "Somente-teste-123!A";
const DIA = 86_400_000;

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
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });
function cookieDe(response: Response, nome: string) {
  const match = (response.headers.get("set-cookie") ?? "").match(new RegExp(`${nome}=([^;]*)`));
  assert.ok(match?.[1], `cookie ${nome} ausente`);
  return `${nome}=${match[1]}`;
}
const tokenDo = (caminho: string) => new URLSearchParams(caminho.split("#")[1]).get("token") ?? "";
const sha256 = (valor: string) => createHash("sha256").update(valor).digest("hex");

type Funcionario = {
  id: string;
  nome: string;
  login: string;
  cargo: string;
  situacao: string;
  sessoesAtivas: number;
  voce: boolean;
  gerenciadoPelaPlataforma: boolean;
  linkPendente: { finalidade: string; expiraEm: string; expirado: boolean } | null;
};

test("funcionários e senhas: permissões, isolamento, sessões e links de uso único", async (t) => {
  const banco = await criarBancoTeste("funcionarios");
  process.env.DATABASE_URL = banco.url;
  const setup = new PrismaClient({ datasources: { db: { url: banco.url } } });
  const { provision, provisionSuperAdmin } = await import("../../scripts/provision");
  const email = await import("../../src/lib/email");
  const rotas = {
    login: await import("../../src/app/api/auth/login/route"),
    me: await import("../../src/app/api/auth/me/route"),
    lista: await import("../../src/app/api/funcionarios/route"),
    item: await import("../../src/app/api/funcionarios/[id]/route"),
    bloquear: await import("../../src/app/api/funcionarios/[id]/bloquear/route"),
    reativar: await import("../../src/app/api/funcionarios/[id]/reativar/route"),
    encerrar: await import("../../src/app/api/funcionarios/[id]/encerrar-sessoes/route"),
    linkSenha: await import("../../src/app/api/funcionarios/[id]/link-senha/route"),
    contaSenha: await import("../../src/app/api/conta/senha/route"),
    solicitar: await import("../../src/app/api/auth/senha/solicitar/route"),
    validar: await import("../../src/app/api/auth/senha/validar/route"),
    redefinir: await import("../../src/app/api/auth/senha/redefinir/route"),
  };
  const { codigoDeLogin } = await import("../../src/lib/plataforma/funcionarios");
  const [codA, codB] = [codigoDeLogin("loja_a"), codigoDeLogin("loja_b")];
  const MARIA = `maria.${codA}`;
  try {
    await banco.preparar(setup);
    await provision(setup, { empresaId: "loja_a", empresaNome: "Loja A", nome: "Dono A", email: "dono.a@example.com", password: SENHA });
    await provision(setup, { empresaId: "loja_b", empresaNome: "Loja B", nome: "Dono B", email: "dono.b@example.com", password: SENHA });
    await provision(setup, { empresaId: "loja_a", nome: "Gerente A", email: "gerente.a@example.com", password: SENHA, cargo: "GERENTE" });
    await provision(setup, { empresaId: "loja_a", nome: "Caixa A", email: "caixa.a@example.com", password: SENHA, cargo: "CAIXA" });
    await provisionSuperAdmin(setup, { nome: "Plataforma", email: "root@example.com", password: SENHA });

    const entrar = (login: string, senha = SENHA) =>
      rotas.login.POST(pedido("/api/auth/login", { method: "POST", body: { usuario: login, senha } }));
    async function sessao(login: string, senha = SENHA) {
      const r = await entrar(login, senha);
      assert.equal(r.status, 200, `login de ${login}`);
      return cookieDe(r, "pdv_session");
    }
    const me = async (cookie: string) => (await rotas.me.GET(pedido("/api/auth/me", { cookie }))).status;
    const listar = async (cookie: string) => {
      const r = await rotas.lista.GET(pedido("/api/funcionarios", { cookie }));
      assert.equal(r.status, 200);
      return ((await r.json()) as { funcionarios: Funcionario[] }).funcionarios;
    };
    const criar = (cookie: string, body: unknown) =>
      rotas.lista.POST(pedido("/api/funcionarios", { method: "POST", cookie, body }));
    const alterar = (cookie: string, id: string, body: unknown) =>
      rotas.item.PATCH(pedido(`/api/funcionarios/${id}`, { method: "PATCH", cookie, body }), params(id));
    const acao = (rota: "bloquear" | "reativar" | "encerrar" | "linkSenha", cookie: string, id: string) => {
      const caminho = { bloquear: "bloquear", reativar: "reativar", encerrar: "encerrar-sessoes", linkSenha: "link-senha" }[rota];
      return rotas[rota].POST(pedido(`/api/funcionarios/${id}/${caminho}`, { method: "POST", cookie }), params(id));
    };
    const validar = async (token: string) =>
      (await rotas.validar.POST(pedido("/api/auth/senha/validar", { method: "POST", body: { token } }))).json();
    const redefinir = (token: string, senha: string) =>
      rotas.redefinir.POST(pedido("/api/auth/senha/redefinir", { method: "POST", body: { token, senha } }));

    const admA = await sessao("dono.a@example.com");
    const admB = await sessao("dono.b@example.com");
    const gerA = await sessao("gerente.a@example.com");
    const caixaA = await sessao("caixa.a@example.com");
    const ids = new Map((await listar(admA)).map((f) => [f.login, f.id]));
    const id = (login: string) => {
      const valor = ids.get(login);
      assert.ok(valor, `funcionário ${login}`);
      return valor;
    };
    let senhaMaria = "";

    await t.test("só o administrador gerencia acessos; a lista não expõe segredos", async () => {
      assert.equal((await rotas.lista.GET(pedido("/api/funcionarios"))).status, 401);
      assert.equal((await rotas.lista.GET(pedido("/api/funcionarios", { cookie: gerA }))).status, 403);
      assert.equal((await rotas.lista.GET(pedido("/api/funcionarios", { cookie: caixaA }))).status, 403);
      const novo = { nome: "Intruso", login: "intruso", cargo: "ADMINISTRADOR" };
      assert.equal((await criar(gerA, novo)).status, 403);
      assert.equal((await criar(caixaA, novo)).status, 403);
      assert.equal((await alterar(gerA, id("caixa.a@example.com"), { cargo: "ADMINISTRADOR" })).status, 403);
      assert.equal((await acao("bloquear", caixaA, id("dono.a@example.com"))).status, 403);
      // Chamada de outra origem (CSRF) é recusada antes de qualquer efeito.
      const outraOrigem = await rotas.lista.POST(
        pedido("/api/funcionarios", { method: "POST", cookie: admA, body: novo, origin: "http://malicioso.teste" }),
      );
      assert.equal(outraOrigem.status, 403);
      assert.equal(await setup.usuario.count({ where: { email: { startsWith: "intruso" } } }), 0);
      const lista = await listar(admA);
      assert.deepEqual(lista.map((f) => f.login).sort(), ["caixa.a@example.com", "dono.a@example.com", "gerente.a@example.com"]);
      assert.equal(lista[0].login, "dono.a@example.com", "administradores primeiro");
      assert.ok(lista.find((f) => f.login === "dono.a@example.com")?.voce);
      assert.doesNotMatch(JSON.stringify(lista), /senhaHash|tokenHash|scrypt|usuarioId/);
    });

    await t.test("cadastro gera convite de uso único guardado só como hash", async () => {
      email.limparCaixaDeSaidaSimulada();
      const r = await criar(admA, { nome: "  Maria   Souza ", login: " Maria ", cargo: "CAIXA" });
      assert.equal(r.status, 201);
      const criado = await r.json();
      assert.equal(criado.funcionario.nome, "Maria Souza");
      assert.equal(criado.funcionario.login, MARIA);
      assert.equal(criado.funcionario.linkPendente.finalidade, "CONVITE");
      ids.set(MARIA, criado.funcionario.id);
      const token = tokenDo(criado.link.caminho);
      assert.match(token, /^[A-Za-z0-9_-]{43}$/);
      // Login criado pela loja não é e-mail: o convite sai pela tela.
      assert.equal(criado.link.emailEnviado, false);
      assert.equal(email.caixaDeSaidaSimulada().length, 0);
      const registros = await setup.tokenRedefinicaoSenha.findMany({ where: { usuario: { email: MARIA } } });
      assert.equal(registros.length, 1);
      assert.equal(registros[0].tokenHash, sha256(token));
      assert.equal(registros[0].finalidade, "CONVITE");
      const horas = (registros[0].expiraEm.getTime() - Date.now()) / 3_600_000;
      assert.ok(horas > 71 && horas <= 72, `validade do convite: ${horas}h`);
      assert.ok(!JSON.stringify(registros).includes(token), "o token em texto não fica no banco");
      const auditoria = await setup.auditLog.findMany({ where: { empresaId: "loja_a", acao: "FUNCIONARIO_CRIADO" } });
      assert.equal(auditoria.length, 1);
      assert.equal(auditoria[0].createdByRole, "ADMINISTRADOR");
      assert.ok(!JSON.stringify(auditoria).includes(token));
      // Antes de aceitar o convite não há senha utilizável.
      assert.equal((await entrar(MARIA, "qualquer-senha-123")).status, 401);
      assert.equal((await criar(admA, { nome: "X", login: "com espaco no meio", cargo: "CAIXA" })).status, 400);
      assert.equal((await criar(admA, { nome: "X", login: "xis", cargo: "SUPER_ADMIN" })).status, 400);
      assert.equal((await criar(admA, { nome: "   ", login: "ypsilon", cargo: "CAIXA" })).status, 400);

      const consulta = await validar(token);
      assert.deepEqual([consulta.valido, consulta.finalidade, consulta.login], [true, "CONVITE", MARIA]);
      assert.equal((await validar("x".repeat(43))).valido, false);
      assert.equal((await validar("curto")).valido, false);
      assert.equal((await redefinir(token, "curta")).status, 400);
      assert.equal((await redefinir(token, MARIA)).status, 400);
      // Dois envios simultâneos do mesmo link: exatamente um vale.
      const candidatas = ["Senha-da-Maria-123!", "Outra-senha-concorrente-1"];
      const respostas = await Promise.all(candidatas.map((senha) => redefinir(token, senha)));
      assert.deepEqual(respostas.map((x) => x.status).sort(), [200, 410]);
      senhaMaria = candidatas[respostas.findIndex((x) => x.status === 200)];
      const reuso = await redefinir(token, "Mais-uma-tentativa-123");
      assert.equal(reuso.status, 410);
      assert.equal((await reuso.json()).codigo, "LINK_INVALIDO");
      assert.equal((await validar(token)).valido, false);
      assert.equal(await me(await sessao(MARIA, senhaMaria)), 200);
      assert.equal(await setup.auditLog.count({ where: { empresaId: "loja_a", acao: "CONVITE_ACEITO" } }), 1);
    });

    await t.test("cadastro não revela logins de outras empresas", async () => {
      const contar = () => setup.usuario.count();
      // Mesmo usuário em duas lojas: as duas cadastram, cada uma com o seu login.
      const b = await criar(admB, { nome: "Outra Maria", login: "maria", cargo: "CAIXA" });
      assert.equal(b.status, 201);
      const mariaB = (await b.json()).funcionario;
      assert.equal(mariaB.login, `maria.${codB}`);
      assert.notEqual(codA, codB);
      // E-mail existente em outra loja, inexistente ou da plataforma: mesma resposta.
      const antes = await contar();
      const recusas = [];
      for (const login of ["dono.a@example.com", "ninguem@example.com", "root@example.com"]) {
        const r = await criar(admB, { nome: "Sonda", login, cargo: "CAIXA" });
        recusas.push(`${r.status} ${await r.text()}`);
      }
      assert.equal(new Set(recusas).size, 1);
      assert.match(recusas[0], /^400 /);
      assert.equal(await contar(), antes);
      // Tentar o login completo da outra loja só cria mais um login próprio.
      const alvo = await criar(admB, { nome: "Sonda", login: MARIA, cargo: "CAIXA" });
      assert.equal(alvo.status, 201);
      assert.equal((await alvo.json()).funcionario.login, `${MARIA}.${codB}`);
      // Código coincidente com o de outra empresa: resolve sem avisar.
      const dono = await setup.usuario.findUniqueOrThrow({ where: { email: "dono.a@example.com" } });
      await setup.usuario.create({
        data: { nome: "Coincidência", email: `carlos.${codB}`, senhaHash: dono.senhaHash, empresas: { create: { empresaId: "loja_a", cargo: "CAIXA" } } },
      });
      const carlos = await criar(admB, { nome: "Carlos", login: "carlos", cargo: "CAIXA" });
      assert.equal(carlos.status, 201);
      assert.equal((await carlos.json()).funcionario.login, `carlos.${codigoDeLogin("loja_b", 12)}`);
      // Dentro da própria loja, a repetição é informada (com ou sem o código).
      for (const login of ["MARIA", MARIA]) {
        const r = await criar(admA, { nome: "Repetida", login, cargo: "CAIXA" });
        assert.equal(r.status, 409);
        assert.equal((await r.json()).codigo, "LOGIN_EM_USO");
      }
      const simultaneos = await Promise.all([1, 2].map(() => criar(admB, { nome: "Ana", login: "ana", cargo: "CAIXA" })));
      assert.deepEqual(simultaneos.map((r) => r.status).sort(), [201, 409]);
      await setup.usuario.deleteMany({ where: { OR: [{ email: { endsWith: codB } }, { email: { endsWith: codigoDeLogin("loja_b", 12) } }] } });
    });

    await t.test("outra empresa não vê nem altera funcionários (404) e não escolhe a empresa pelo corpo", async () => {
      assert.deepEqual((await listar(admB)).map((f) => f.login), ["dono.b@example.com"]);
      const maria = id(MARIA);
      assert.equal((await alterar(admB, maria, { cargo: "ADMINISTRADOR" })).status, 404);
      assert.equal((await alterar(admB, maria, { nome: "Renomeada" })).status, 404);
      for (const rota of ["bloquear", "reativar", "encerrar", "linkSenha"] as const)
        assert.equal((await acao(rota, admB, maria)).status, 404, rota);
      const intacta = (await listar(admA)).find((f) => f.login === MARIA);
      assert.equal(intacta?.nome, "Maria Souza");
      assert.equal(intacta?.situacao, "ATIVO");
      assert.equal(await setup.tokenRedefinicaoSenha.count({ where: { usuario: { email: MARIA }, usadoEm: null } }), 0);
      const r = await criar(admB, { nome: "João", login: "joao", cargo: "CAIXA", empresaId: "loja_a" });
      assert.equal(r.status, 201);
      const vinculo = await setup.usuarioEmpresa.findFirst({ where: { usuario: { email: `joao.${codB}` } } });
      assert.equal(vinculo?.empresaId, "loja_b");
    });

    await t.test("mudar cargo e bloquear encerram sessões; ninguém mexe no próprio acesso", async () => {
      const maria = id(MARIA);
      const sessaoMaria = await sessao(MARIA, senhaMaria);
      const r = await alterar(admA, maria, { cargo: "GERENTE" });
      assert.equal(r.status, 200);
      const corpo = await r.json();
      assert.equal(corpo.funcionario.cargo, "GERENTE");
      assert.ok(corpo.sessoesEncerradas >= 1);
      assert.equal(await me(sessaoMaria), 401);
      const alteracao = await setup.auditLog.findFirst({ where: { acao: "FUNCIONARIO_ALTERADO", entidadeId: maria } });
      assert.deepEqual(JSON.parse(alteracao?.detalhes ?? "{}").depois, { nome: "Maria Souza", cargo: "GERENTE" });
      // Só o nome: sessões continuam.
      const sessaoNome = await sessao(MARIA, senhaMaria);
      const nome = await alterar(admA, maria, { nome: "Maria S. Lima" });
      assert.equal((await nome.json()).sessoesEncerradas, 0);
      assert.equal(await me(sessaoNome), 200);

      const bloqueio = await acao("bloquear", admA, maria);
      assert.equal(bloqueio.status, 200);
      assert.equal((await bloqueio.json()).funcionario.situacao, "BLOQUEADO");
      assert.equal(await me(sessaoNome), 401);
      assert.equal((await entrar(MARIA, senhaMaria)).status, 401);
      assert.equal((await (await acao("bloquear", admA, maria)).json()).alterado, false, "bloqueio repetido não duplica");
      assert.equal((await acao("linkSenha", admA, maria)).status, 409, "sem link para quem está bloqueado");
      assert.equal((await acao("reativar", admA, maria)).status, 200);
      assert.equal(await me(await sessao(MARIA, senhaMaria)), 200);

      const proprio = id("dono.a@example.com");
      const rebaixar = await alterar(admA, proprio, { cargo: "CAIXA" });
      assert.equal(rebaixar.status, 409);
      assert.equal((await rebaixar.json()).codigo, "PROPRIO_ACESSO");
      assert.equal((await acao("bloquear", admA, proprio)).status, 409);
      assert.equal((await acao("linkSenha", admA, proprio)).status, 409);
      assert.equal(await me(admA), 200);

      // Encerrar sessões de outro funcionário e, na própria conta, só as outras.
      const caixaOutra = await sessao("caixa.a@example.com");
      const encerradas = await acao("encerrar", admA, id("caixa.a@example.com"));
      assert.ok((await encerradas.json()).sessoesEncerradas >= 2);
      assert.equal(await me(caixaOutra), 401);
      assert.equal(await me(caixaA), 401);
      const admA2 = await sessao("dono.a@example.com");
      const proprias = await acao("encerrar", admA, proprio);
      assert.equal((await proprias.json()).sessoesEncerradas, 1);
      assert.equal(await me(admA2), 401);
      assert.equal(await me(admA), 200, "a sessão em uso continua");
    });

    await t.test("pedidos simultâneos não deixam a empresa sem administrador", async () => {
      const maria = id(MARIA);
      const proprio = id("dono.a@example.com");
      assert.equal((await alterar(admA, maria, { cargo: "ADMINISTRADOR" })).status, 200);
      const mariaAdm = await sessao(MARIA, senhaMaria);
      const [a, b] = await Promise.all([
        alterar(admA, maria, { cargo: "CAIXA" }),
        alterar(mariaAdm, proprio, { cargo: "CAIXA" }),
      ]);
      const status = [a.status, b.status];
      assert.equal(status.filter((s) => s === 200).length, 1, `resultados: ${status}`);
      const administradores = await setup.usuarioEmpresa.count({
        where: { empresaId: "loja_a", cargo: "ADMINISTRADOR", ativo: true },
      });
      assert.equal(administradores, 1);
      // Volta ao estado conhecido: dono A administrador, Maria caixa.
      if (b.status === 200) {
        const mariaNova = await sessao(MARIA, senhaMaria);
        assert.equal((await alterar(mariaNova, proprio, { cargo: "ADMINISTRADOR" })).status, 200);
      }
      const atual = await sessao("dono.a@example.com");
      const mariaAtual = (await listar(atual)).find((f) => f.login === MARIA);
      if (mariaAtual?.cargo !== "CAIXA") assert.equal((await alterar(atual, maria, { cargo: "CAIXA" })).status, 200);
      ids.set("__adm", atual);
    });

    await t.test("link de senha: login da loja sai na tela; e-mail só vai para a própria pessoa", async () => {
      const adm = ids.get("__adm") ?? admA;
      email.limparCaixaDeSaidaSimulada();
      const daLoja = await (await acao("linkSenha", adm, id(MARIA))).json();
      assert.match(tokenDo(daLoja.link.caminho), /^[A-Za-z0-9_-]{43}$/);
      assert.equal(daLoja.link.emailEnviado, false);
      assert.equal(daLoja.funcionario.linkPendente.finalidade, "REDEFINICAO");
      assert.equal(email.caixaDeSaidaSimulada().length, 0);
      assert.equal((await redefinir(tokenDo(daLoja.link.caminho), "Maria-senha-nova-123")).status, 200);
      senhaMaria = "Maria-senha-nova-123";
      assert.equal(await me(await sessao(MARIA, senhaMaria)), 200);

      const caixa = await sessao("caixa.a@example.com");
      const r = await acao("linkSenha", adm, id("caixa.a@example.com"));
      assert.equal(r.status, 200);
      const texto = await r.text();
      const { link } = JSON.parse(texto);
      assert.deepEqual([link.caminho, link.finalidade, link.emailEnviado], [null, "REDEFINICAO", true]);
      const horas = (new Date(link.expiraEm).getTime() - Date.now()) / 3_600_000;
      assert.ok(horas > 23 && horas <= 24);
      const enviadas = email.caixaDeSaidaSimulada();
      assert.deepEqual(enviadas.map((m) => m.para), ["caixa.a@example.com"]);
      const token = enviadas[0].texto.match(/#token=([A-Za-z0-9_-]{43})/)?.[1] ?? "";
      assert.ok(token && !texto.includes(token), "o administrador não recebe o link de uma conta pessoal");
      // A senha antiga vale até o link ser usado.
      assert.equal(await me(caixa), 200);
      assert.equal((await redefinir(token, "Caixa-senha-nova-123")).status, 200);
      assert.equal(await me(caixa), 401);
      assert.equal((await entrar("caixa.a@example.com")).status, 401);
      assert.equal(await me(await sessao("caixa.a@example.com", "Caixa-senha-nova-123")), 200);
    });

    await t.test("conta com acesso a uma ou a várias empresas: respostas iguais em toda a gestão", async () => {
      const adm = ids.get("__adm") ?? admA;
      const { senhaHash } = await setup.usuario.findUniqueOrThrow({ where: { email: "gerente.a@example.com" } });
      const donoB = await setup.usuario.findUniqueOrThrow({ where: { email: "dono.b@example.com" } });
      // Pares idênticos na loja A; só o segundo de cada par também acessa a loja B.
      const conta = async (login: string, outraEmpresa: boolean) => {
        const u = await setup.usuario.create({ data: { nome: "Pessoa", email: login, senhaHash } });
        const vinculo = await setup.usuarioEmpresa.create({ data: { usuarioId: u.id, empresaId: "loja_a", cargo: "CAIXA" } });
        if (outraEmpresa) {
          await setup.usuarioEmpresa.create({ data: { usuarioId: u.id, empresaId: "loja_b", cargo: "GERENTE" } });
          // Na loja B há sessão aberta e link pendente, gerado pelo administrador de lá.
          await setup.sessaoUsuario.create({ data: { id: `sessao-b-${u.id}`, usuarioId: u.id, empresaId: "loja_b", expiraEm: new Date(Date.now() + DIA) } });
          if (login.includes("@"))
            await setup.tokenRedefinicaoSenha.create({ data: { usuarioId: u.id, tokenHash: sha256(login), criadoPor: donoB.id, expiraEm: new Date(Date.now() + DIA) } });
        }
        return { login, usuarioId: u.id, id: vinculo.id };
      };
      const pares = [
        [await conta("uma@example.com", false), await conta("duas@example.com", true)],
        [await conta(`uma.${codA}`, false), await conta(`duas.${codA}`, true)],
      ];
      // Troca o que identifica cada conta; o resto precisa ser igual, inclusive o formato.
      const neutro = (texto: string, c: { login: string; id: string }) =>
        texto
          .replaceAll(c.id, "ID")
          .replaceAll(c.login, "LOGIN")
          .replace(/token=[A-Za-z0-9_-]{43}/g, "TOKEN")
          .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "DATA");
      for (const [uma, duas] of pares) {
        const igual = async (passo: string, fazer: (c: typeof uma) => Promise<Response>) => {
          const [a, b] = [await fazer(uma), await fazer(duas)];
          const [corpoA, corpoB] = [neutro(await a.text(), uma), neutro(await b.text(), duas)];
          assert.deepEqual([b.status, corpoB], [a.status, corpoA], `${uma.login}: ${passo}`);
          assert.doesNotMatch(corpoB, /loja_b|Loja B/, passo);
          return { status: a.status, corpo: corpoA };
        };
        const naLista = async (passo: string) => {
          const lista = await listar(adm);
          const [a, b] = [uma, duas].map((c) => neutro(JSON.stringify(lista.find((f) => f.id === c.id)), c));
          assert.equal(b, a, `${uma.login}: lista ${passo}`);
          return a;
        };
        const daLoja = !uma.login.includes("@");
        assert.match(await naLista("inicial"), new RegExp(`"linkPendente":null,"sessoesAtivas":0,"gerenciadoPelaPlataforma":${!daLoja}`));
        assert.equal((await igual("renomear", (c) => alterar(adm, c.id, { nome: "Outro nome" }))).status, daLoja ? 200 : 409);
        assert.equal((await igual("mudar cargo", (c) => alterar(adm, c.id, { cargo: "GERENTE" }))).status, 200);
        email.limparCaixaDeSaidaSimulada();
        assert.equal((await igual("link de senha", (c) => acao("linkSenha", adm, c.id))).status, 200);
        assert.equal(email.caixaDeSaidaSimulada().length, daLoja ? 0 : 2);
        await naLista("depois do link");
        // O link de uma conta da plataforma foi para o e-mail da pessoa: a loja não o acompanha.
        assert.match((await igual("bloquear", (c) => acao("bloquear", adm, c.id))).corpo, daLoja ? /"expirado":true/ : /"linkPendente":null/);
        await igual("link com acesso bloqueado", (c) => acao("linkSenha", adm, c.id));
        await naLista("bloqueada");
        await igual("reativar", (c) => acao("reativar", adm, c.id));
        await igual("encerrar sessões", (c) => acao("encerrar", adm, c.id));
        // Nenhuma ação da loja A chega à loja B.
        const naB = await setup.usuarioEmpresa.findUniqueOrThrow({ where: { usuarioId_empresaId: { usuarioId: duas.usuarioId, empresaId: "loja_b" } } });
        assert.deepEqual([naB.ativo, naB.cargo], [true, "GERENTE"]);
        assert.equal((await setup.sessaoUsuario.findUniqueOrThrow({ where: { id: `sessao-b-${duas.usuarioId}` } })).revogadaEm, null);
      }
      // Sem envio de e-mail, a recusa também é a mesma para as duas.
      delete process.env.PDV_EMAIL_PROVEDOR;
      const recusas = await Promise.all(pares[0].map(async (c) => (await acao("linkSenha", adm, c.id)).text()));
      process.env.PDV_EMAIL_PROVEDOR = "simulado";
      assert.equal(recusas[0], recusas[1]);
      assert.match(recusas[0], /CONTA_DA_PLATAFORMA/);

      // Quem administra um login da loja A define a senha dele, mas ela só abre a loja A.
      const [, duasLogin] = pares[1];
      const gerado = await (await acao("linkSenha", adm, duasLogin.id)).json();
      assert.equal((await redefinir(tokenDo(gerado.link.caminho), "Senha-definida-pela-loja-A")).status, 200);
      const aberta = await rotas.me.GET(pedido("/api/auth/me", { cookie: await sessao(duasLogin.login, "Senha-definida-pela-loja-A") }));
      assert.equal((await aberta.json()).empresaId, "loja_a");
      assert.equal((await acao("bloquear", adm, duasLogin.id)).status, 200);
      assert.equal((await entrar(duasLogin.login, "Senha-definida-pela-loja-A")).status, 401, "bloqueado na A não entra na B");
      await setup.usuario.deleteMany({ where: { id: { in: pares.flat().map((c) => c.usuarioId) } } });
    });

    await t.test("esqueci minha senha: mesma resposta para qualquer login, limites e sessões encerradas", async () => {
      email.limparCaixaDeSaidaSimulada();
      // Funcionário bloqueado com convite pendente.
      const adm = ids.get("__adm") ?? admA;
      const pedro = await (await criar(adm, { nome: "Pedro", login: "pedro", cargo: "CAIXA" })).json();
      assert.equal((await acao("bloquear", adm, pedro.funcionario.id)).status, 200);
      assert.equal(await setup.tokenRedefinicaoSenha.count({ where: { usuario: { email: `pedro.${codA}` }, expiraEm: { gt: new Date() } } }), 0);
      email.limparCaixaDeSaidaSimulada();
      const solicitar = (login: string, ip?: string) =>
        rotas.solicitar.POST(
          pedido("/api/auth/senha/solicitar", { method: "POST", body: { login }, headers: ip ? { "x-forwarded-for": ip } : {} }),
        );
      const respostas: { status: number; corpo: string; ms: number }[] = [];
      for (const login of ["gerente.a@example.com", "ninguem@example.com", `pedro.${codA}`, "root@example.com", "sem-email-local"]) {
        const inicio = Date.now();
        const r = await solicitar(login);
        respostas.push({ status: r.status, corpo: await r.text(), ms: Date.now() - inicio });
      }
      assert.deepEqual(new Set(respostas.map((r) => r.status)), new Set([202]));
      assert.equal(new Set(respostas.map((r) => r.corpo)).size, 1, "corpo idêntico em todos os casos");
      for (const r of respostas) assert.ok(r.ms >= 390, `tempo mínimo de resposta: ${r.ms}ms`);
      const caixa = email.caixaDeSaidaSimulada();
      assert.deepEqual(caixa.map((m) => m.para), ["gerente.a@example.com"]);
      assert.equal(await setup.tokenRedefinicaoSenha.count({ where: { usuario: { email: "root@example.com" } } }), 0);
      const token = caixa[0].texto.match(/#token=([A-Za-z0-9_-]{43})/)?.[1] ?? "";
      const registro = await setup.tokenRedefinicaoSenha.findUniqueOrThrow({ where: { tokenHash: sha256(token) } });
      const minutos = (registro.expiraEm.getTime() - Date.now()) / 60_000;
      assert.ok(minutos > 29 && minutos <= 30, `validade: ${minutos} min`);

      // Limite por conta: 3 pedidos em 15 minutos (o 4º é recusado, exista a conta ou não).
      assert.equal((await solicitar("gerente.a@example.com")).status, 202);
      assert.equal((await solicitar("gerente.a@example.com")).status, 202);
      assert.equal((await solicitar("gerente.a@example.com")).status, 429);
      for (let i = 0; i < 3; i++) await solicitar("ninguem@example.com");
      assert.equal((await solicitar("ninguem@example.com")).status, 429);
      // Limite por IP do cliente (o endereço visto pelo proxy, o último da lista).
      let ultimo = 0;
      for (let i = 0; i < 11; i++) ultimo = (await solicitar(`varredura${i}@example.com`, `198.51.100.9, 203.0.113.${i % 2}`)).status;
      assert.notEqual(ultimo, 429, "IPs diferentes informados pelo proxy não somam");
      for (let i = 0; i < 11; i++) ultimo = (await solicitar(`outro${i}@example.com`, `10.0.0.${i}, 203.0.113.50`)).status;
      assert.equal(ultimo, 429, "o endereço forjado à esquerda não contorna o limite");

      // O último link emitido vale; tentativas de login bloqueadas são liberadas pela troca.
      const sessaoGerente = await sessao("gerente.a@example.com");
      const tokens = email.caixaDeSaidaSimulada().map((m) => m.texto.match(/#token=([A-Za-z0-9_-]{43})/)?.[1] ?? "");
      const ultimoToken = tokens.at(-1) ?? "";
      assert.equal((await validar(token)).valido, tokens.length === 1, "links anteriores deixam de valer");
      for (let i = 0; i < 10; i++) await entrar("gerente.a@example.com", "senha-errada-123456");
      assert.equal((await entrar("gerente.a@example.com")).status, 429);
      assert.equal((await redefinir(ultimoToken, "Gerente-senha-nova-123")).status, 200);
      assert.equal(await me(sessaoGerente), 401);
      assert.equal(await me(gerA), 401);
      assert.equal(await me(await sessao("gerente.a@example.com", "Gerente-senha-nova-123")), 200);

      // Sem provedor de e-mail configurado: mesma resposta e nenhum link emitido.
      delete process.env.PDV_EMAIL_PROVEDOR;
      email.limparCaixaDeSaidaSimulada();
      const antes = await setup.tokenRedefinicaoSenha.count();
      assert.equal((await solicitar("caixa.a@example.com")).status, 202);
      assert.equal(email.caixaDeSaidaSimulada().length, 0);
      assert.equal(await setup.tokenRedefinicaoSenha.count(), antes);
      process.env.PDV_EMAIL_PROVEDOR = "simulado";
    });

    await t.test("troca da própria senha exige a atual e encerra as outras sessões", async () => {
      const atual = await sessao("caixa.a@example.com", "Caixa-senha-nova-123");
      const outra = await sessao("caixa.a@example.com", "Caixa-senha-nova-123");
      const trocar = (cookie: string, body: unknown) =>
        rotas.contaSenha.POST(pedido("/api/conta/senha", { method: "POST", cookie, body }));
      const errada = await trocar(atual, { senhaAtual: "nao-e-esta-senha", novaSenha: "Caixa-senha-final-123" });
      assert.equal(errada.status, 400);
      assert.equal((await errada.json()).codigo, "SENHA_ATUAL_INCORRETA");
      assert.equal((await trocar(atual, { senhaAtual: "Caixa-senha-nova-123", novaSenha: "Caixa-senha-nova-123" })).status, 400);
      const ok = await trocar(atual, { senhaAtual: "Caixa-senha-nova-123", novaSenha: "Caixa-senha-final-123" });
      assert.equal(ok.status, 200);
      // A sessão aberta no teste anterior também é encerrada (todas, menos a atual).
      assert.equal((await ok.json()).outrasSessoesEncerradas, 2);
      assert.equal(await me(atual), 200);
      assert.equal(await me(outra), 401);
      assert.equal((await entrar("caixa.a@example.com", "Caixa-senha-nova-123")).status, 401);
      assert.equal((await entrar("caixa.a@example.com", "Caixa-senha-final-123")).status, 200);
      assert.equal(await setup.auditLog.count({ where: { acao: "SENHA_ALTERADA", createdByRole: "CAIXA" } }), 1);
    });

    await t.test("licença restrita: bloquear e encerrar sessões seguem liberados; o resto não", async () => {
      const adm = ids.get("__adm") ?? admA;
      const plano = await setup.plano.create({ data: { nome: "Plano de teste", duracaoDias: 30 } });
      await setup.licencaEmpresa.create({
        data: { empresaId: "loja_a", planoId: plano.id, status: "ATIVA", expiraEm: new Date(Date.now() - 10 * DIA) },
      });
      const maria = id(MARIA);
      assert.equal((await rotas.lista.GET(pedido("/api/funcionarios", { cookie: adm }))).status, 200);
      const novo = await criar(adm, { nome: "Novo", login: "novo", cargo: "CAIXA" });
      assert.equal(novo.status, 402);
      assert.equal((await novo.json()).codigo, "LICENCA_RESTRITA");
      assert.equal((await alterar(adm, maria, { cargo: "GERENTE" })).status, 402);
      assert.equal((await acao("linkSenha", adm, maria)).status, 402);
      assert.equal((await acao("encerrar", adm, maria)).status, 200);
      assert.equal((await acao("bloquear", adm, maria)).status, 200);
      assert.equal((await acao("reativar", adm, maria)).status, 402);
      const conta = await rotas.contaSenha.POST(
        pedido("/api/conta/senha", { method: "POST", cookie: adm, body: { senhaAtual: "errada-de-proposito", novaSenha: "Qualquer-senha-123" } }),
      );
      assert.equal(conta.status, 400, "a troca da própria senha não é barrada pela licença");
    });
  } finally {
    await setup.$disconnect();
    const { coreDb } = await import("../../src/lib/db-core");
    await coreDb.$disconnect();
    await banco.remover();
  }
});
