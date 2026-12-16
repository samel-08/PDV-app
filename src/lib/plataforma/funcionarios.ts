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
 * - nome e senha de quem também acessa outra empresa não mudam por aqui;
 * - cada alteração grava auditoria na mesma transação.
 */
import { randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { coreDb } from "@/lib/db-core";
import { enviarEmail, pareceEmail } from "@/lib/email";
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
  /** Também acessa outra empresa: nome e senha são gerenciados pela plataforma. */
  compartilhado: boolean;
  voce: boolean;
  criadoEm: Date;
};

export type LinkEntregue = {
  /** Caminho com o token; a tela monta o endereço com a própria origem. */
  caminho: string;
  finalidade: FinalidadeToken;
  expiraEm: Date;
  emailEnviado: boolean;
};

const LOGIN = /^[a-z0-9][a-z0-9._@+-]{2,253}$/;
const ORDEM_CARGO: Record<Cargo, number> = { ADMINISTRADOR: 0, GERENTE: 1, CAIXA: 2 };

export function normalizarLogin(login: string) {
  const valor = login.trim().toLowerCase();
  if (!LOGIN.test(valor))
    throw new AccessError(
      "Login inválido. Use de 3 a 254 caracteres: letras, números, ponto, hífen, sublinhado, @ ou +, sem espaços.",
      400,
    );
  return valor;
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
    where: { id: vinculoId, empresaId },
    select: {
      id: true,
      cargo: true,
      ativo: true,
      usuarioId: true,
      usuario: {
        select: {
          nome: true,
          email: true,
          status: true,
          roleGlobal: true,
          _count: { select: { empresas: true } },
        },
      },
    },
  });
  if (!alvo) throw new AccessError("Funcionário não encontrado.", 404);
  if (alvo.usuario.roleGlobal)
    throw new AccessError("Esta conta é gerenciada pela plataforma.", 403);
  return alvo;
}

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
          _count: { select: { empresas: true } },
          tokensSenha: {
            where: { usadoEm: null },
            orderBy: { criadoEm: "desc" },
            take: 1,
            select: { finalidade: true, expiraEm: true },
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
    const token = v.usuario.tokensSenha[0];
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
      compartilhado: v.usuario._count.empresas > 1,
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

export function listarFuncionarios(ctx: ContextoFuncionarios) {
  return listar(ctx);
}

async function obter(ctx: ContextoFuncionarios, vinculoId: string) {
  const [funcionario] = await listar(ctx, vinculoId);
  if (!funcionario) throw new AccessError("Funcionário não encontrado.", 404);
  return funcionario;
}

async function entregarLink(
  base: string | null,
  login: string,
  nome: string,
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
  return { caminho, finalidade, expiraEm: emitido.expiraEm, emailEnviado };
}

export async function criarFuncionario(
  ctx: ContextoFuncionarios,
  entrada: { nome: string; login: string; cargo: string },
  base: string | null,
) {
  const nome = normalizarNome(entrada.nome);
  const login = normalizarLogin(entrada.login);
  const cargo = validarCargo(entrada.cargo);
  // Até o convite ser aceito, a senha é o hash de um segredo descartado: o login
  // recusa a conta com o mesmo custo de qualquer outra (sem diferença de tempo).
  const senhaHash = await hashPassword(randomBytes(32).toString("base64url"));
  let criado;
  try {
    criado = await coreDb.$transaction(async (tx) => {
      await travarEmpresa(tx, ctx.empresaId);
      await confirmarAdministrador(tx, ctx);
      const existente = await tx.usuario.findUnique({ where: { email: login }, select: { id: true } });
      if (existente)
        throw new AccessError("Este login já está em uso. Escolha outro.", 409, "LOGIN_EM_USO");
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
      return { vinculoId: vinculo.id, convite };
    });
  } catch (error) {
    // Mesmo login criado ao mesmo tempo em outra empresa: o índice único decide.
    if ((error as { code?: string }).code === "P2002")
      throw new AccessError("Este login já está em uso. Escolha outro.", 409, "LOGIN_EM_USO");
    throw error;
  }
  return {
    funcionario: await obter(ctx, criado.vinculoId),
    link: await entregarLink(base, login, nome, criado.convite, "CONVITE"),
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
      if (alvo.usuario._count.empresas > 1)
        throw new AccessError(
          "Este funcionário também acessa outra empresa; o nome dele só pode ser alterado pela plataforma.",
          409,
          "CONTA_COMPARTILHADA",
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
    // Convite ou link de senha pendente deixa de valer se não houver outro acesso
    // ativo. O registro fica (expirado) para a tela indicar o convite pendente.
    const outrosAcessos = await tx.usuarioEmpresa.count({
      where: { usuarioId: alvo.usuarioId, ativo: true, id: { not: alvo.id } },
    });
    if (outrosAcessos === 0)
      await tx.tokenRedefinicaoSenha.updateMany({
        where: { usuarioId: alvo.usuarioId, usadoEm: null, expiraEm: { gt: agora } },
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
 * Link de senha gerado pelo administrador para um funcionário que esqueceu a
 * senha ou perdeu o convite. Só para contas desta empresa apenas.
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
    if (alvo.usuario._count.empresas > 1)
      throw new AccessError(
        "Este funcionário também acessa outra empresa; a senha dele não pode ser redefinida por aqui.",
        409,
        "CONTA_COMPARTILHADA",
      );
    // Convite ainda não aceito continua sendo convite (nova validade completa).
    const ultimo = await tx.tokenRedefinicaoSenha.findFirst({
      where: { usuarioId: alvo.usuarioId },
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
    return { token, finalidade, login: alvo.usuario.email, nome: alvo.usuario.nome };
  });
  return {
    link: await entregarLink(base, emitido.login, emitido.nome, emitido.token, emitido.finalidade),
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
