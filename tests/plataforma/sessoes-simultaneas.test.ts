/**
 * Links e sessões disputados ao mesmo tempo: duas emissões, login com a senha
 * antiga durante a redefinição e bloqueio durante o uso do link. As pausas são
 * forçadas, para a disputa acontecer sempre. Roda nos dois bancos.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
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
const LOGIN = "pessoa@example.com";
const tokenDe = (texto: string) => texto.match(/#token=([A-Za-z0-9_-]{43})/)?.[1] ?? "";
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const dormir = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
type Funcao = (...args: unknown[]) => unknown;

function sinal() {
  let avisar!: () => void;
  const chegou = new Promise<void>((resolve) => (avisar = resolve));
  return { avisar, chegou };
}

function pedido(path: string, method = "GET", body?: unknown, cookie?: string) {
  return new Request(ORIGIN + path, {
    method,
    headers: { origin: ORIGIN, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test("links e sessões disputados ao mesmo tempo", async (t) => {
  const banco = await criarBancoTeste("simultaneas");
  process.env.DATABASE_URL = banco.url;
  const db = new PrismaClient({ datasources: { db: { url: banco.url } } });
  const { provision, provisionSuperAdmin } = await import("../../scripts/provision");
  const { coreDb } = await import("../../src/lib/db-core");
  const { emitirLinkPeloTerminal, solicitarRedefinicao } = await import("../../src/lib/plataforma/senha-tokens");
  const rotas = {
    login: (await import("../../src/app/api/auth/login/route")).POST,
    painel: (await import("../../src/app/api/admin/auth/login/route")).POST,
    criar: (await import("../../src/app/api/funcionarios/route")).POST,
    bloquear: (await import("../../src/app/api/funcionarios/[id]/bloquear/route")).POST,
    redefinir: (await import("../../src/app/api/auth/senha/redefinir/route")).POST,
  };
  const entrar = (usuario: string, senha = SENHA) => rotas.login(pedido("/api/auth/login", "POST", { usuario, senha }));
  const redefinir = (token: string, senha: string) => rotas.redefinir(pedido("/api/auth/senha/redefinir", "POST", { token, senha }));

  const original = coreDb.$transaction as unknown as Funcao;
  /** Troca o $transaction das rotas por `nova` enquanto `executar` roda. */
  async function comTransacao(nova: Funcao, executar: () => Promise<void>) {
    const cliente = coreDb as unknown as { $transaction: Funcao };
    cliente.$transaction = nova;
    try {
      await executar();
    } finally {
      cliente.$transaction = original;
    }
  }

  try {
    await banco.preparar(db);
    await provision(db, { empresaId: "loja", empresaNome: "Loja", nome: "Dono", email: "dono@example.com", password: SENHA });
    await provision(db, { empresaId: "loja", nome: "Pessoa", email: LOGIN, password: SENHA, cargo: "CAIXA" });
    const pessoa = await db.usuario.findUniqueOrThrow({ where: { email: LOGIN } });
    const emitir = async () =>
      tokenDe((await emitirLinkPeloTerminal({ login: LOGIN, conta: pessoa.id, responsavel: "Suporte", motivo: "Teste" }, ORIGIN)).link);

    await t.test("duas emissões simultâneas deixam um só link válido", async () => {
      // A primeira já gravou o link e ainda não confirmou quando a segunda começa.
      const pronta = sinal();
      let primeira = true;
      await comTransacao(
        (corpo, opcoes) => {
          if (!primeira) return original.call(coreDb, corpo, opcoes);
          primeira = false;
          return original.call(coreDb, async (tx: unknown) => {
            const resultado = await (corpo as Funcao)(tx);
            pronta.avisar();
            await dormir(700);
            return resultado;
          }, opcoes);
        },
        async () => {
          const terminal = emitir();
          await pronta.chegou;
          const mensagem = await solicitarRedefinicao(LOGIN, ORIGIN, {});
          assert.ok((await terminal) && tokenDe(mensagem?.texto ?? ""));
        },
      );
      assert.equal(await db.tokenRedefinicaoSenha.count({ where: { usuarioId: pessoa.id, usadoEm: null } }), 1);
    });

    await t.test("login com a senha antiga que termina depois da redefinição não abre sessão", async () => {
      const token = await emitir();
      const conferida = sinal();
      const trocada = sinal();
      await comTransacao(
        async (...args) => {
          // Só a abertura da sessão usa uma lista: espera a redefinição terminar.
          if (Array.isArray(args[0])) {
            conferida.avisar();
            await trocada.chegou;
          }
          return original.apply(coreDb, args);
        },
        async () => {
          const login = entrar(LOGIN);
          await conferida.chegou;
          try {
            assert.equal((await redefinir(token, "Senha-nova-da-pessoa")).status, 200);
          } finally {
            trocada.avisar();
          }
          const resposta = await login;
          const errada = await entrar(LOGIN, "senha-errada-123");
          assert.deepEqual([resposta.status, await resposta.text()], [401, await errada.text()], "a mesma recusa de senha errada");
          assert.equal(resposta.headers.get("set-cookie"), null);
        },
      );
      assert.equal(await db.sessaoUsuario.count({ where: { usuarioId: pessoa.id, revogadaEm: null } }), 0);
      assert.equal((await entrar(LOGIN, "Senha-nova-da-pessoa")).status, 200);
    });

    await t.test("login que termina depois do bloqueio não deixa sessão para a reativação", async () => {
      const dono = (await entrar("dono@example.com")).headers.get("set-cookie")!.split(";")[0];
      const { id } = await db.usuarioEmpresa.findFirstOrThrow({ where: { usuarioId: pessoa.id } });
      await db.sessaoUsuario.deleteMany({ where: { usuarioId: pessoa.id } });
      const conferida = sinal();
      const bloqueada = sinal();
      await comTransacao(
        async (...args) => {
          if (Array.isArray(args[0])) {
            conferida.avisar();
            await bloqueada.chegou;
          }
          return original.apply(coreDb, args);
        },
        async () => {
          const login = entrar(LOGIN, "Senha-nova-da-pessoa");
          await conferida.chegou;
          try {
            assert.equal((await rotas.bloquear(pedido(`/api/funcionarios/${id}/bloquear`, "POST", undefined, dono), params(id))).status, 200);
          } finally {
            bloqueada.avisar();
          }
          assert.equal((await login).status, 401);
        },
      );
      assert.equal(await db.sessaoUsuario.count({ where: { usuarioId: pessoa.id } }), 0);
    });

    await t.test("bloquear enquanto o link é usado: os dois respondem e não sobra sessão", async () => {
      const cookie = (await entrar("dono@example.com")).headers.get("set-cookie")!.split(";")[0];
      const criada = await rotas.criar(pedido("/api/funcionarios", "POST", { nome: "Maria", login: "maria", cargo: "CAIXA" }, cookie));
      const { funcionario, link } = await criada.json();
      const maria = await db.usuario.findUniqueOrThrow({ where: { email: funcionario.login } });
      await db.sessaoUsuario.create({ data: { id: "sessao-maria", usuarioId: maria.id, empresaId: "loja", expiraEm: new Date(Date.now() + 9e6) } });
      // O uso do link para depois de marcar o link e antes de encerrar as sessões.
      const marcado = sinal();
      let armado = true;
      await comTransacao(
        (corpo, opcoes) => {
          if (!armado || typeof corpo !== "function") return original.call(coreDb, corpo, opcoes);
          armado = false;
          return original.call(coreDb, (tx: Record<string | symbol, unknown>) => {
            const links = tx.tokenRedefinicaoSenha as Record<string | symbol, Funcao>;
            const pausado = new Proxy(links, {
              get: (alvo, campo) =>
                campo !== "updateMany"
                  ? alvo[campo]
                  : async (dados: unknown) => {
                      const resultado = await alvo.updateMany(dados);
                      marcado.avisar();
                      await dormir(500);
                      return resultado;
                    },
            });
            return (corpo as Funcao)(new Proxy(tx, { get: (alvo, campo) => (campo === "tokenRedefinicaoSenha" ? pausado : alvo[campo]) }));
          }, opcoes);
        },
        async () => {
          const uso = redefinir(tokenDe(link.caminho), "Senha-da-maria-1");
          await marcado.chegou;
          const bloqueio = await rotas.bloquear(pedido(`/api/funcionarios/${funcionario.id}/bloquear`, "POST", undefined, cookie), params(funcionario.id));
          assert.deepEqual([(await uso).status, bloqueio.status], [200, 200]);
        },
      );
      assert.equal(await db.sessaoUsuario.count({ where: { usuarioId: maria.id, revogadaEm: null } }), 0);
      assert.equal((await entrar(funcionario.login, "Senha-da-maria-1")).status, 401, "o bloqueio vale");
    });

    await t.test("login do painel com a senha antiga durante admin:create não abre sessão", async () => {
      const conta = { nome: "Painel", email: "root@example.com" };
      await provisionSuperAdmin(db, { ...conta, password: SENHA });
      const conferida = sinal();
      const trocada = sinal();
      await comTransacao(
        async (...args) => {
          conferida.avisar();
          await trocada.chegou;
          return original.apply(coreDb, args);
        },
        async () => {
          // A consulta de limite do painel não usa transação de callback: a primeira é a da sessão.
          const login = rotas.painel(pedido("/api/admin/auth/login", "POST", { email: conta.email, senha: SENHA }));
          await conferida.chegou;
          try {
            await provisionSuperAdmin(db, { ...conta, password: "Senha-nova-do-painel", resetExisting: true });
          } finally {
            trocada.avisar();
          }
          assert.equal((await login).status, 401);
        },
      );
      assert.equal(await db.sessaoAdmin.count({ where: { revogadaEm: null } }), 0);
    });
  } finally {
    await db.$disconnect();
    await coreDb.$disconnect();
    await banco.remover();
  }
});
