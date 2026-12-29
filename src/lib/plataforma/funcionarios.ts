/**
 * Fachada ESTREITA da gestão de funcionários para as rotas /api/funcionarios
 * (só ADMINISTRADOR) e /api/conta (qualquer cargo, apenas a própria conta).
 *
 * Toda função recebe o contexto da sessão: empresaId e usuarioId vêm do
 * tenantRoute, nunca do corpo da requisição. Só vínculos UsuarioEmpresa daquela
 * empresa são visíveis; o id de um vínculo de outra empresa resulta em 404.
 *
 * Regras de acesso:
 * - cargos possíveis: ADMINISTRADOR, GERENTE e CAIXA;
 * - ninguém altera o próprio cargo nem bloqueia o próprio acesso;
 * - a empresa nunca fica sem administrador ativo. A linha da empresa é travada
 *   no início de cada alteração, e o cargo de quem age é conferido de novo
 *   depois da trava: dois administradores rebaixando um ao outro ao mesmo tempo
 *   não deixam a empresa sem administrador;
 * - mudar o cargo ou bloquear encerra as sessões do funcionário na empresa;
 * - o login criado aqui recebe o código da empresa ("maria.k3x9fa"): escolher um
 *   login nunca revela se ele existe em outra loja;
 * - toda resposta é calculada SÓ com dados desta empresa. Nenhuma consulta conta
 *   ou lê vínculos de outras: uma conta que também acessa outra loja se comporta
 *   exatamente como uma que não acessa;
 * - por isso a regra de nome e senha segue quem criou o login. Login com o código
 *   desta loja é mantido por ela. Os demais (e-mails, criados pela plataforma)
 *   são pessoais: o nome não muda aqui, e o link de senha vai só para o e-mail da
 *   pessoa, nunca para a tela do administrador, que assim não assume uma conta
 *   que pode abrir outra loja;
 * - cada alteração grava auditoria na mesma transação.
 */
import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { coreDb } from "@/lib/db-core";
import { enviarEmail, pareceEmail, provedorEmail } from "@/lib/email";
import { hashPassword, verifyPassword } from "@/lib/password";
import { registrarAuditoria, type Ator } from "@/lib/plataforma/auditoria";
import { LIMITES, registrarTentativa } from "@/lib/plataforma/limites";
import {
  emitirToken,
  linkDeSenha,
  validarNovaSenha,
  VALIDADE_LINK,
  type FinalidadeToken,
} from "@/lib/plataforma/senha-tokens";
import { AccessError, CARGOS, type Cargo, type TenantContext } from "@/lib/tenant-context";

export { CARGOS };
export { origemDosLinks } from "@/lib/plataforma/senha-tokens";

export type ContextoFuncionarios = Pick<TenantContext, "usuarioId" | "empresaId" | "cargo" | "sessaoId"> & {
  ip?: string | null;
  userAgent?: string | null;
};

export type Funcionario = {
  id: string;
  nome: string;
  login: string;
  cargo: Cargo;
  situacao: "ATIVO" | "BLOQUEADO" | "BLOQUEADO_PLATAFORMA";
  /** Convite ou link de senha ainda não usado (pode já ter expirado). */
  linkPendente: { finalidade: FinalidadeToken; expiraEm: Date; expirado: boolean } | null;
  sessoesAtivas: number;
  /** Login não criado por esta loja: nome fixo e link de senha só por e-mail. */
  gerenciadoPelaPlataforma: boolean;
  voce: boolean;
  criadoEm: Date;
};

export type LinkEntregue = {
  /** Caminho com o token; a tela monta o endereço. null quando foi só por e-mail. */
  caminho: string | null;
  finalidade: FinalidadeToken;
  expiraEm: Date;
  emailEnviado: boolean;
};

/** Tamanhos de código em uso; os maiores só entram em caso de coincidência. */
const TAMANHOS_CODIGO = [6, 12, 24];
const USUARIO = /^[a-z0-9][a-z0-9._-]{2,59}$/;
const ORDEM_CARGO: Record<Cargo, number> = { ADMINISTRADOR: 0, GERENTE: 1, CAIXA: 2 };

/** Código curto e fixo da empresa que completa os logins criados pela loja. */
export function codigoDeLogin(empresaId: string, tamanho = 6) {
  const alfabeto = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = createHash("sha256").update(`pdv-login:${empresaId}`).digest();
  return Array.from(bytes.subarray(0, tamanho), (b) => alfabeto[b % alfabeto.length]).join("");
}

/** O login foi criado por esta loja? Depende só do texto do login e do id da loja. */
export function loginDaLoja(login: string, empresaId: string) {
  return TAMANHOS_CODIGO.some((tamanho) => login.endsWith(`.${codigoDeLogin(empresaId, tamanho)}`));
}

/**
 * Vínculos que um login pode abrir. O login criado por uma loja só abre aquela
 * loja: quem o administra (nome, senha) não ganha acesso a nenhuma outra.
 */
export function vinculosDoLogin<T extends { empresaId: string }>(login: string, vinculos: T[]): T[] {
  const daLoja = vinculos.filter((v) => loginDaLoja(login, v.empresaId));
  return daLoja.length ? daLoja : vinculos;
}

function normalizarUsuario(login: string, empresaId: string) {
  const valor = login.trim().toLowerCase();
  // A regra vale para qualquer e-mail, exista ou não: a recusa não informa nada.
  if (valor.includes("@"))
    throw new AccessError(
      "Use um nome de usuário, sem @. O sistema completa o login com o código da loja.",
      400,
    );
  const sufixo = `.${codigoDeLogin(empresaId)}`;
  const usuario = valor.endsWith(sufixo) ? valor.slice(0, -sufixo.length) : valor;
  if (!USUARIO.test(usuario))
    throw new AccessError(
      "Usuário inválido. Use de 3 a 60 caracteres: letras sem acento, números, ponto, hífen ou sublinhado.",
      400,
    );
  return usuario;
}

/**
 * Login livre para esta empresa. Só um funcionário da própria loja gera recusa.
 * Se o login pertencer a outra (coincidência de código), usa um código mais
 * longo sem avisar.
 */
async function escolherLogin(tx: Prisma.TransactionClient, empresaId: string, usuario: string) {
  for (const tamanho of TAMANHOS_CODIGO) {
    const login = `${usuario}.${codigoDeLogin(empresaId, tamanho)}`;
    const existente = await tx.usuario.findUnique({
      where: { email: login },
      select: { empresas: { where: { empresaId }, select: { id: true } } },
    });
    if (!existente) return login;
    if (existente.empresas.length)
      throw new AccessError("Já existe um funcionário com este usuário na loja. Escolha outro.", 409, "LOGIN_EM_USO");
  }
  throw new AccessError("Não foi possível cadastrar agora. Tente novamente.", 409);
}

function normalizarNome(nome: string) {
  const valor = nome.trim().replace(/\s+/g, " ");
  if (!valor || valor.length > 120)
    throw new AccessError("Informe o nome com até 120 caracteres.", 400);
  return valor;
}

function validarCargo(cargo: string): Cargo {
  if (!CARGOS.includes(cargo as Cargo)) throw new AccessError("Cargo inválido.", 400);
  return cargo as Cargo;
}

const ator = (ctx: ContextoFuncionarios): Ator => ({
  usuarioId: ctx.usuarioId,
  papel: ctx.cargo,
  ip: ctx.ip ?? null,
  userAgent: ctx.userAgent ?? null,
});

/**
 * Atualização sem efeito que trava a linha da empresa até o fim da transação
 * (PostgreSQL); no SQLite a escrita já é serializada. Também confirma que a
 * empresa segue ativa.
 */
async function travarEmpresa(tx: Prisma.TransactionClient, empresaId: string) {
  const { count } = await tx.empresa.updateMany({
    where: { id: empresaId, status: "ATIVA" },
    data: { status: "ATIVA" },
  });
  if (count !== 1) throw new AccessError("Empresa indisponível.", 403);
}

/** Depois da trava: quem age ainda é administrador ativo desta empresa? */
async function confirmarAdministrador(tx: Prisma.TransactionClient, ctx: ContextoFuncionarios) {
  const vinculo = await tx.usuarioEmpresa.findUnique({
    where: { usuarioId_empresaId: { usuarioId: ctx.usuarioId, empresaId: ctx.empresaId } },
    select: { ativo: true, cargo: true, usuario: { select: { status: true } } },
  });
  if (!vinculo?.ativo || vinculo.cargo !== "ADMINISTRADOR" || vinculo.usuario.status !== "ATIVO")
    throw new AccessError("Você não tem mais permissão para esta operação.", 403);
}

async function carregarAlvo(tx: Prisma.TransactionClient, empresaId: string, vinculoId: string) {
  const alvo = await tx.usuarioEmpresa.findFirst({
    // O mesmo filtro da lista: o que não aparece nela responde 404 aqui.
    where: { id: vinculoId, empresaId, usuario: { roleGlobal: null } },
    select: {
      id: true,
      cargo: true,
      ativo: true,
      usuarioId: true,
      usuario: { select: { nome: true, email: true, status: true } },
    },
  });
  if (!alvo) throw new AccessError("Funcionário não encontrado.", 404);
  return { ...alvo, daLoja: loginDaLoja(alvo.usuario.email, empresaId) };
}

/** Quem tem acesso ativo a esta empresa. */
async function equipeAtiva(db: Pick<Prisma.TransactionClient, "usuarioEmpresa">, empresaId: string) {
  const vinculos = await db.usuarioEmpresa.findMany({
    where: { empresaId, ativo: true },
    select: { usuarioId: true },
  });
  return vinculos.map((v) => v.usuarioId);
}

/**
 * Links de senha que esta loja pode conhecer. Num login pessoal, só os gerados
 * por alguém da equipe: um link pedido em outra loja não aparece nem é alterado.
 */
const linksVisiveis = (daLoja: boolean, equipe: string[]) =>
  daLoja ? {} : { criadoPor: { in: equipe } };

/** Defesa em profundidade: além de quem age, existe outro administrador ativo? */
async function garantirOutroAdministrador(
  tx: Prisma.TransactionClient,
  empresaId: string,
  excetoVinculoId: string,
) {
  const outros = await tx.usuarioEmpresa.count({
    where: {
      empresaId,
      cargo: "ADMINISTRADOR",
      ativo: true,
      id: { not: excetoVinculoId },
      usuario: { status: "ATIVO", roleGlobal: null },
    },
  });
  if (outros === 0)
    throw new AccessError(
      "A empresa precisa de pelo menos um administrador ativo.",
      409,
      "ULTIMO_ADMINISTRADOR",
    );
}

async function encerrarSessoesDe(
  tx: Prisma.TransactionClient,
  usuarioId: string,
  empresaId: string,
  agora: Date,
  excetoSessao?: string,
) {
  const { count } = await tx.sessaoUsuario.updateMany({
    where: {
      usuarioId,
      empresaId,
      revogadaEm: null,
      expiraEm: { gt: agora },
      ...(excetoSessao ? { id: { not: excetoSessao } } : {}),
    },
    data: { revogadaEm: agora },
  });
  return count;
}

async function listar(ctx: ContextoFuncionarios, vinculoId?: string, agora = new Date()) {
  const equipe = await equipeAtiva(coreDb, ctx.empresaId);
  const vinculos = await coreDb.usuarioEmpresa.findMany({
    where: { empresaId: ctx.empresaId, usuario: { roleGlobal: null }, ...(vinculoId ? { id: vinculoId } : {}) },
    select: {
      id: true,
      cargo: true,
      ativo: true,
      createdAt: true,
      usuarioId: true,
      usuario: {
        select: {
          nome: true,
          email: true,
          status: true,
          tokensSenha: {
            where: { usadoEm: null },
            orderBy: { criadoEm: "desc" },
            take: 1,
            select: { finalidade: true, expiraEm: true, criadoPor: true },
          },
        },
      },
    },
  });
  const sessoes = await coreDb.sessaoUsuario.groupBy({
    by: ["usuarioId"],
    where: {
      empresaId: ctx.empresaId,
      revogadaEm: null,
      expiraEm: { gt: agora },
      usuarioId: { in: vinculos.map((v) => v.usuarioId) },
    },
    _count: { _all: true },
  });
  const porUsuario = new Map(sessoes.map((s) => [s.usuarioId, s._count._all]));
  const lista: Funcionario[] = vinculos.map((v) => {
    const daLoja = loginDaLoja(v.usuario.email, ctx.empresaId);
    const token = v.usuario.tokensSenha.find((t) => daLoja || equipe.includes(t.criadoPor ?? ""));
    return {
      id: v.id,
      nome: v.usuario.nome,
      login: v.usuario.email,
      // Cargo fora da lista nunca autentica (tenantRoute); aqui só é exibido.
      cargo: v.cargo as Cargo,
      situacao:
        v.usuario.status !== "ATIVO" ? "BLOQUEADO_PLATAFORMA" : v.ativo ? "ATIVO" : "BLOQUEADO",
      linkPendente: token
        ? {
            finalidade: token.finalidade as FinalidadeToken,
            expiraEm: token.expiraEm,
            expirado: token.expiraEm <= agora,
          }
        : null,
      sessoesAtivas: porUsuario.get(v.usuarioId) ?? 0,
      gerenciadoPelaPlataforma: !daLoja,
      voce: v.usuarioId === ctx.usuarioId,
      criadoEm: v.createdAt,
    };
  });
  return lista.sort(
    (a, b) =>
      Number(a.situacao !== "ATIVO") - Number(b.situacao !== "ATIVO") ||
      ORDEM_CARGO[a.cargo] - ORDEM_CARGO[b.cargo] ||
      a.nome.localeCompare(b.nome, "pt-BR"),
  );
}

export async function listarFuncionarios(ctx: ContextoFuncionarios) {
  return { funcionarios: await listar(ctx), codigoLogin: codigoDeLogin(ctx.empresaId) };
}

async function obter(ctx: ContextoFuncionarios, vinculoId: string) {
  const [funcionario] = await listar(ctx, vinculoId);
  if (!funcionario) throw new AccessError("Funcionário não encontrado.", 404);
  return funcionario;
}

async function entregarLink(
  base: string | null,
  { login, nome, daLoja }: { login: string; nome: string; daLoja: boolean },
  emitido: { token: string; expiraEm: Date },
  finalidade: FinalidadeToken,
): Promise<LinkEntregue> {
  const caminho = `/redefinir-senha#token=${emitido.token}`;
  let emailEnviado = false;
  if (base && pareceEmail(login)) {
    const horas = Math.round((emitido.expiraEm.getTime() - Date.now()) / 3_600_000);
    emailEnviado = await enviarEmail({
      para: login,
      categoria: finalidade === "CONVITE" ? "convite" : "senha",
      assunto:
        finalidade === "CONVITE"
          ? "Seu acesso ao PDV Comércio"
          : "Redefinição de senha do PDV Comércio",
      texto: [
        `Olá, ${nome}.`,
        "",
        finalidade === "CONVITE"
          ? `Você recebeu acesso ao PDV Comércio com o login ${login}. Crie sua senha pelo link abaixo:`
          : "O administrador da sua loja gerou um link para você definir uma senha nova:",
        linkDeSenha(base, emitido.token),
        "",
        `O link vale por cerca de ${horas} horas e só pode ser usado uma vez.`,
      ].join("\n"),
    });
  }
  if (!daLoja && !emailEnviado)
    throw new AccessError("Não foi possível enviar o e-mail agora. Tente novamente.", 503);
  return { caminho: daLoja ? caminho : null, finalidade, expiraEm: emitido.expiraEm, emailEnviado };
}

export async function criarFuncionario(
  ctx: ContextoFuncionarios,
  entrada: { nome: string; login: string; cargo: string },
  base: string | null,
) {
  const nome = normalizarNome(entrada.nome);
  const usuarioEscolhido = normalizarUsuario(entrada.login, ctx.empresaId);
  const cargo = validarCargo(entrada.cargo);
  // Até o convite ser aceito, a senha é o hash de um segredo descartado: o login
  // recusa a conta com o mesmo custo de qualquer outra (sem diferença de tempo).
  const senhaHash = await hashPassword(randomBytes(32).toString("base64url"));
  let criado;
  try {
    criado = await coreDb.$transaction(async (tx) => {
      await travarEmpresa(tx, ctx.empresaId);
      await confirmarAdministrador(tx, ctx);
      const login = await escolherLogin(tx, ctx.empresaId, usuarioEscolhido);
      const usuario = await tx.usuario.create({ data: { nome, email: login, senhaHash } });
      const vinculo = await tx.usuarioEmpresa.create({
        data: { usuarioId: usuario.id, empresaId: ctx.empresaId, cargo },
      });
      const convite = await emitirToken(tx, {
        usuarioId: usuario.id,
        finalidade: "CONVITE",
        validadeMs: VALIDADE_LINK.convite,
        criadoPor: ctx.usuarioId,
      });
      await registrarAuditoria(tx, ator(ctx), {
        acao: "FUNCIONARIO_CRIADO",
        empresaId: ctx.empresaId,
        entidade: "UsuarioEmpresa",
        entidadeId: vinculo.id,
        detalhes: { nome, login, cargo },
      });
      return { vinculoId: vinculo.id, login, convite };
    });
  } catch (error) {
    // Dentro da empresa a trava já ordena os cadastros; a mensagem não cita o login.
    if ((error as { code?: string }).code === "P2002")
      throw new AccessError("Não foi possível cadastrar agora. Tente novamente.", 409);
    throw error;
  }
  return {
    funcionario: await obter(ctx, criado.vinculoId),
    link: await entregarLink(base, { login: criado.login, nome, daLoja: true }, criado.convite, "CONVITE"),
  };
}

export async function alterarFuncionario(
  ctx: ContextoFuncionarios,
  vinculoId: string,
  entrada: { nome?: string; cargo?: string },
  agora = new Date(),
) {
  const cargoNovo = entrada.cargo === undefined ? undefined : validarCargo(entrada.cargo);
  const nomeNovo = entrada.nome === undefined ? undefined : normalizarNome(entrada.nome);
  const resultado = await coreDb.$transaction(async (tx) => {
    await travarEmpresa(tx, ctx.empresaId);
    await confirmarAdministrador(tx, ctx);
    const alvo = await carregarAlvo(tx, ctx.empresaId, vinculoId);
    const antes = { nome: alvo.usuario.nome, cargo: alvo.cargo };
    const depois = { ...antes };
    let sessoesEncerradas = 0;
    if (cargoNovo && cargoNovo !== alvo.cargo) {
      if (alvo.usuarioId === ctx.usuarioId)
        throw new AccessError(
          "Você não pode alterar o próprio cargo. Peça a outro administrador.",
          409,
          "PROPRIO_ACESSO",
        );
      if (alvo.cargo === "ADMINISTRADOR" && alvo.ativo)
        await garantirOutroAdministrador(tx, ctx.empresaId, alvo.id);
      await tx.usuarioEmpresa.update({ where: { id: alvo.id }, data: { cargo: cargoNovo } });
      sessoesEncerradas = await encerrarSessoesDe(tx, alvo.usuarioId, ctx.empresaId, agora);
      depois.cargo = cargoNovo;
    }
    if (nomeNovo !== undefined && nomeNovo !== alvo.usuario.nome) {
      if (!alvo.daLoja)
        throw new AccessError(
          "Esta conta é gerenciada pela plataforma. Fale com o suporte para alterar o nome.",
          409,
          "CONTA_DA_PLATAFORMA",
        );
      await tx.usuario.update({ where: { id: alvo.usuarioId }, data: { nome: nomeNovo } });
      depois.nome = nomeNovo;
    }
    const alterado = antes.nome !== depois.nome || antes.cargo !== depois.cargo;
    if (alterado)
      await registrarAuditoria(tx, ator(ctx), {
        acao: "FUNCIONARIO_ALTERADO",
        empresaId: ctx.empresaId,
        entidade: "UsuarioEmpresa",
        entidadeId: alvo.id,
        detalhes: { antes, depois, sessoesEncerradas },
      });
    return { alterado, sessoesEncerradas };
  });
  return { ...resultado, funcionario: await obter(ctx, vinculoId) };
}

export async function bloquearFuncionario(
  ctx: ContextoFuncionarios,
  vinculoId: string,
  agora = new Date(),
) {
  const resultado = await coreDb.$transaction(async (tx) => {
    await travarEmpresa(tx, ctx.empresaId);
    await confirmarAdministrador(tx, ctx);
    const alvo = await carregarAlvo(tx, ctx.empresaId, vinculoId);
    if (alvo.usuarioId === ctx.usuarioId)
      throw new AccessError("Você não pode bloquear o próprio acesso.", 409, "PROPRIO_ACESSO");
    if (!alvo.ativo) return { alterado: false, sessoesEncerradas: 0 };
    if (alvo.cargo === "ADMINISTRADOR") await garantirOutroAdministrador(tx, ctx.empresaId, alvo.id);
    await tx.usuarioEmpresa.update({ where: { id: alvo.id }, data: { ativo: false } });
    const sessoesEncerradas = await encerrarSessoesDe(tx, alvo.usuarioId, ctx.empresaId, agora);
    // Os links pendentes desta loja deixam de valer, tenha a pessoa outro acesso
    // ou não. O registro fica (expirado) para a tela indicar o convite pendente.
    const equipe = await equipeAtiva(tx, ctx.empresaId);
    await tx.tokenRedefinicaoSenha.updateMany({
      where: {
        usuarioId: alvo.usuarioId,
        usadoEm: null,
        expiraEm: { gt: agora },
        ...linksVisiveis(alvo.daLoja, equipe),
      },
      data: { expiraEm: agora },
    });
    await registrarAuditoria(tx, ator(ctx), {
      acao: "FUNCIONARIO_BLOQUEADO",
      empresaId: ctx.empresaId,
      entidade: "UsuarioEmpresa",
      entidadeId: alvo.id,
      detalhes: { cargo: alvo.cargo, sessoesEncerradas },
    });
    return { alterado: true, sessoesEncerradas };
  });
  return { ...resultado, funcionario: await obter(ctx, vinculoId) };
}

export async function reativarFuncionario(ctx: ContextoFuncionarios, vinculoId: string) {
  const resultado = await coreDb.$transaction(async (tx) => {
    await travarEmpresa(tx, ctx.empresaId);
    await confirmarAdministrador(tx, ctx);
    const alvo = await carregarAlvo(tx, ctx.empresaId, vinculoId);
    if (alvo.ativo) return { alterado: false };
    if (alvo.usuario.status !== "ATIVO")
      throw new AccessError(
        "Esta conta foi bloqueada pela plataforma. Fale com o suporte.",
        409,
        "BLOQUEADO_PLATAFORMA",
      );
    await tx.usuarioEmpresa.update({ where: { id: alvo.id }, data: { ativo: true } });
    await registrarAuditoria(tx, ator(ctx), {
      acao: "FUNCIONARIO_REATIVADO",
      empresaId: ctx.empresaId,
      entidade: "UsuarioEmpresa",
      entidadeId: alvo.id,
      detalhes: { cargo: alvo.cargo },
    });
    return { alterado: true };
  });
  return { ...resultado, funcionario: await obter(ctx, vinculoId) };
}

/** Encerra as sessões do funcionário nesta empresa; na própria conta, mantém a sessão atual. */
export async function encerrarSessoesFuncionario(
  ctx: ContextoFuncionarios,
  vinculoId: string,
  agora = new Date(),
) {
  const resultado = await coreDb.$transaction(async (tx) => {
    await confirmarAdministrador(tx, ctx);
    const alvo = await carregarAlvo(tx, ctx.empresaId, vinculoId);
    const propria = alvo.usuarioId === ctx.usuarioId;
    const sessoesEncerradas = await encerrarSessoesDe(
      tx,
      alvo.usuarioId,
      ctx.empresaId,
      agora,
      propria ? ctx.sessaoId : undefined,
    );
    await registrarAuditoria(tx, ator(ctx), {
      acao: "FUNCIONARIO_SESSOES_ENCERRADAS",
      empresaId: ctx.empresaId,
      entidade: "UsuarioEmpresa",
      entidadeId: alvo.id,
      detalhes: { sessoesEncerradas, propria },
    });
    return { sessoesEncerradas };
  });
  return { ...resultado, funcionario: await obter(ctx, vinculoId) };
}

/**
 * Link de senha para um funcionário que esqueceu a senha ou perdeu o convite. Num
 * login da loja, volta para o administrador entregar. Nos demais, vai só para o
 * e-mail da pessoa.
 */
export async function gerarLinkSenha(
  ctx: ContextoFuncionarios,
  vinculoId: string,
  base: string | null,
) {
  const emitido = await coreDb.$transaction(async (tx) => {
    await travarEmpresa(tx, ctx.empresaId);
    await confirmarAdministrador(tx, ctx);
    const alvo = await carregarAlvo(tx, ctx.empresaId, vinculoId);
    if (alvo.usuarioId === ctx.usuarioId)
      throw new AccessError(
        "Para trocar a sua própria senha, use \"Alterar senha\" no topo da tela.",
        409,
        "PROPRIO_ACESSO",
      );
    if (!alvo.ativo || alvo.usuario.status !== "ATIVO")
      throw new AccessError("Reative o funcionário antes de gerar um link de senha.", 409);
    if (!alvo.daLoja && !(base && provedorEmail() && pareceEmail(alvo.usuario.email)))
      throw new AccessError(
        "O link desta conta só pode ir para o e-mail da pessoa, e o envio de e-mails não está disponível. Fale com o suporte ou cadastre um login da loja para o funcionário.",
        409,
        "CONTA_DA_PLATAFORMA",
      );
    // Convite ainda não aceito continua sendo convite (nova validade completa).
    const equipe = await equipeAtiva(tx, ctx.empresaId);
    const ultimo = await tx.tokenRedefinicaoSenha.findFirst({
      where: { usuarioId: alvo.usuarioId, ...linksVisiveis(alvo.daLoja, equipe) },
      orderBy: { criadoEm: "desc" },
      select: { finalidade: true, usadoEm: true },
    });
    const finalidade: FinalidadeToken =
      ultimo?.finalidade === "CONVITE" && !ultimo.usadoEm ? "CONVITE" : "REDEFINICAO";
    const token = await emitirToken(tx, {
      usuarioId: alvo.usuarioId,
      finalidade,
      validadeMs: finalidade === "CONVITE" ? VALIDADE_LINK.convite : VALIDADE_LINK.administrador,
      criadoPor: ctx.usuarioId,
    });
    await registrarAuditoria(tx, ator(ctx), {
      acao: "SENHA_LINK_GERADO",
      empresaId: ctx.empresaId,
      entidade: "UsuarioEmpresa",
      entidadeId: alvo.id,
      detalhes: { finalidade, expiraEm: token.expiraEm },
    });
    const conta = { login: alvo.usuario.email, nome: alvo.usuario.nome, daLoja: alvo.daLoja };
    return { token, finalidade, conta };
  });
  return {
    link: await entregarLink(base, emitido.conta, emitido.token, emitido.finalidade),
    funcionario: await obter(ctx, vinculoId),
  };
}

/**
 * Troca da própria senha (qualquer cargo), exigindo a senha atual. Encerra as
 * outras sessões do usuário e invalida links de senha pendentes.
 */
export async function alterarPropriaSenha(
  ctx: ContextoFuncionarios,
  entrada: { senhaAtual: string; novaSenha: string },
  agora = new Date(),
) {
  const limite = await registrarTentativa(LIMITES.trocarSenha(ctx.usuarioId), agora);
  if (limite.bloqueado)
    throw new AccessError("Muitas tentativas. Aguarde alguns minutos e tente de novo.", 429);
  const usuario = await coreDb.usuario.findUnique({
    where: { id: ctx.usuarioId },
    select: { email: true, senhaHash: true },
  });
  if (!usuario) throw new AccessError("Sessão encerrada.", 401);
  if (!(await verifyPassword(entrada.senhaAtual, usuario.senhaHash)))
    throw new AccessError("A senha atual não confere.", 400, "SENHA_ATUAL_INCORRETA");
  validarNovaSenha(entrada.novaSenha, usuario.email);
  if (entrada.novaSenha === entrada.senhaAtual)
    throw new AccessError("A nova senha precisa ser diferente da atual.", 400);
  const senhaHash = await hashPassword(entrada.novaSenha);
  return coreDb.$transaction(async (tx) => {
    // Condicionada ao hash lido: uma redefinição simultânea não é sobrescrita.
    const { count } = await tx.usuario.updateMany({
      where: { id: ctx.usuarioId, senhaHash: usuario.senhaHash },
      data: { senhaHash },
    });
    if (count !== 1)
      throw new AccessError("A senha foi alterada em outro lugar. Entre novamente.", 409);
    const sessoes = await tx.sessaoUsuario.updateMany({
      where: {
        usuarioId: ctx.usuarioId,
        revogadaEm: null,
        expiraEm: { gt: agora },
        id: { not: ctx.sessaoId },
      },
      data: { revogadaEm: agora },
    });
    await tx.sessaoAdmin.updateMany({
      where: { usuarioId: ctx.usuarioId, revogadaEm: null },
      data: { revogadaEm: agora },
    });
    await tx.tokenRedefinicaoSenha.deleteMany({ where: { usuarioId: ctx.usuarioId, usadoEm: null } });
    await registrarAuditoria(tx, ator(ctx), {
      acao: "SENHA_ALTERADA",
      empresaId: ctx.empresaId,
      entidade: "Usuario",
      entidadeId: ctx.usuarioId,
      detalhes: { outrasSessoesEncerradas: sessoes.count },
    });
    return { outrasSessoesEncerradas: sessoes.count };
  });
}
