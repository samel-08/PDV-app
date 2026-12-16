/**
 * Links de senha de uso único: convite de primeiro acesso e redefinição.
 *
 * O token (32 bytes aleatórios, base64url) só existe no link entregue à pessoa;
 * o banco guarda apenas o SHA-256. Emitir um link novo apaga os anteriores do
 * usuário. O consumo é atômico (updateMany condicionado a "não usado e não
 * expirado"): dois envios simultâneos do mesmo link não valem duas vezes. Depois
 * da troca, todas as sessões do usuário são encerradas.
 *
 * Contas da plataforma (SUPER_ADMIN) não usam estes links: a senha delas é
 * redefinida pelo terminal (npm run admin:create).
 */
import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { coreDb } from "@/lib/db-core";
import { pareceEmail, provedorEmail, type MensagemEmail } from "@/lib/email";
import { hashPassword } from "@/lib/password";
import { registrarAuditoria } from "@/lib/plataforma/auditoria";
import { chaveLimite } from "@/lib/plataforma/limites";
import { AccessError, CARGOS, type Cargo } from "@/lib/tenant-context";

export type FinalidadeToken = "REDEFINICAO" | "CONVITE";

export const VALIDADE_LINK = {
  /** Pedido público em "Esqueci minha senha", enviado por e-mail. */
  solicitacao: 30 * 60_000,
  /** Link gerado pelo administrador da loja para um funcionário. */
  administrador: 24 * 3_600_000,
  /** Convite de primeiro acesso de um funcionário novo. */
  convite: 72 * 3_600_000,
} as const;

const FORMATO_TOKEN = /^[A-Za-z0-9_-]{43}$/;

export function hashToken(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Link aberto pela pessoa; o token vai no fragmento (#), que não chega a logs de servidor. */
export function linkDeSenha(base: string, token: string) {
  return `${base.replace(/\/+$/, "")}/redefinir-senha#token=${token}`;
}

/**
 * Origem usada nos links. Em produção só APP_ORIGIN: o cabeçalho Host da
 * requisição pode ser forjado e desviaria o link enviado por e-mail.
 */
export function origemDosLinks(req: Request, env: NodeJS.ProcessEnv = process.env) {
  const configurada = env.APP_ORIGIN?.trim();
  if (configurada) return configurada;
  return env.NODE_ENV === "production" ? null : new URL(req.url).origin;
}

export function validarNovaSenha(senha: string, login?: string) {
  if (senha.length < 12 || senha.length > 256)
    throw new AccessError("A senha precisa ter de 12 a 256 caracteres.", 400);
  if (login && senha.trim().toLowerCase() === login.toLowerCase())
    throw new AccessError("A senha não pode ser igual ao login.", 400);
}

const linkInvalido = () =>
  new AccessError(
    "Este link é inválido, já foi usado ou expirou. Peça um novo link.",
    410,
    "LINK_INVALIDO",
  );

/** Chaves de limite de login que deixam de fazer sentido depois da troca de senha. */
function chavesDeLogin(login: string) {
  return [chaveLimite("login", login), chaveLimite("admin", login)];
}

/** Gera um link novo e apaga os anteriores do usuário (só o último vale). */
export async function emitirToken(
  tx: Prisma.TransactionClient,
  entrada: {
    usuarioId: string;
    finalidade: FinalidadeToken;
    validadeMs: number;
    criadoPor: string | null;
  },
  agora = new Date(),
) {
  const token = randomBytes(32).toString("base64url");
  await tx.tokenRedefinicaoSenha.deleteMany({ where: { usuarioId: entrada.usuarioId } });
  const registro = await tx.tokenRedefinicaoSenha.create({
    data: {
      usuarioId: entrada.usuarioId,
      tokenHash: hashToken(token),
      finalidade: entrada.finalidade,
      criadoPor: entrada.criadoPor,
      expiraEm: new Date(agora.getTime() + entrada.validadeMs),
    },
  });
  return { token, expiraEm: registro.expiraEm };
}

type UsuarioDoToken = {
  status: string;
  roleGlobal: string | null;
  empresas: { empresaId: string; cargo: string }[];
};
function utilizavel(
  registro: { usadoEm: Date | null; expiraEm: Date; finalidade: string; usuario: UsuarioDoToken },
  agora: Date,
) {
  return (
    !registro.usadoEm &&
    registro.expiraEm > agora &&
    ["REDEFINICAO", "CONVITE"].includes(registro.finalidade) &&
    registro.usuario.status === "ATIVO" &&
    !registro.usuario.roleGlobal &&
    registro.usuario.empresas.length > 0
  );
}

const usuarioComVinculos = {
  usuario: {
    include: {
      empresas: {
        where: { ativo: true, empresa: { status: "ATIVA" } },
        select: { empresaId: true, cargo: true },
      },
    },
  },
} as const;

/** Consulta sem consumir: a página mostra para qual login a senha será definida. */
export async function consultarToken(token: string, agora = new Date()) {
  if (!FORMATO_TOKEN.test(token)) return null;
  const registro = await coreDb.tokenRedefinicaoSenha.findUnique({
    where: { tokenHash: hashToken(token) },
    include: usuarioComVinculos,
  });
  if (!registro || !utilizavel(registro, agora)) return null;
  return {
    finalidade: registro.finalidade as FinalidadeToken,
    login: registro.usuario.email,
    nome: registro.usuario.nome,
    expiraEm: registro.expiraEm,
  };
}

/**
 * Define a nova senha e encerra todas as sessões do usuário. O hash (scrypt,
 * lento de propósito) é calculado antes da transação para não segurar travas.
 */
export async function redefinirComToken(
  entrada: { token: string; senha: string },
  origem: { ip?: string | null; userAgent?: string | null },
  agora = new Date(),
) {
  if (!FORMATO_TOKEN.test(entrada.token)) throw linkInvalido();
  validarNovaSenha(entrada.senha);
  const senhaHash = await hashPassword(entrada.senha);
  return coreDb.$transaction(async (tx) => {
    const registro = await tx.tokenRedefinicaoSenha.findUnique({
      where: { tokenHash: hashToken(entrada.token) },
      include: usuarioComVinculos,
    });
    if (!registro || !utilizavel(registro, agora)) throw linkInvalido();
    validarNovaSenha(entrada.senha, registro.usuario.email);
    const { count } = await tx.tokenRedefinicaoSenha.updateMany({
      where: { id: registro.id, usadoEm: null, expiraEm: { gt: agora } },
      data: { usadoEm: agora },
    });
    if (count !== 1) throw linkInvalido();
    const usuarioId = registro.usuarioId;
    await tx.usuario.update({ where: { id: usuarioId }, data: { senhaHash } });
    const sessoes = await tx.sessaoUsuario.updateMany({
      where: { usuarioId, revogadaEm: null, expiraEm: { gt: agora } },
      data: { revogadaEm: agora },
    });
    await tx.sessaoAdmin.updateMany({
      where: { usuarioId, revogadaEm: null, expiraEm: { gt: agora } },
      data: { revogadaEm: agora },
    });
    await tx.tokenRedefinicaoSenha.deleteMany({
      where: { usuarioId, id: { not: registro.id } },
    });
    await tx.loginThrottle.deleteMany({
      where: { id: { in: chavesDeLogin(registro.usuario.email) } },
    });
    const acao = registro.finalidade === "CONVITE" ? "CONVITE_ACEITO" : "SENHA_REDEFINIDA";
    for (const vinculo of registro.usuario.empresas)
      await registrarAuditoria(
        tx,
        {
          usuarioId,
          papel: CARGOS.includes(vinculo.cargo as Cargo) ? (vinculo.cargo as Cargo) : "SISTEMA",
          ...origem,
        },
        {
          acao,
          empresaId: vinculo.empresaId,
          entidade: "Usuario",
          entidadeId: usuarioId,
          detalhes: { via: registro.criadoPor ? "link do administrador" : "e-mail", sessoesEncerradas: sessoes.count },
        },
      );
    return { finalidade: registro.finalidade as FinalidadeToken, login: registro.usuario.email };
  });
}

/**
 * "Esqueci minha senha". Devolve a mensagem a enviar ou null, sem que quem
 * chama possa distinguir os motivos (conta inexistente, bloqueada, login que
 * não é e-mail, sem provedor de e-mail): a rota responde igual em todos os casos.
 */
export async function solicitarRedefinicao(
  loginInformado: string,
  base: string | null,
  origem: { ip?: string | null; userAgent?: string | null },
  agora = new Date(),
): Promise<MensagemEmail | null> {
  const login = loginInformado.trim().toLowerCase();
  if (!base || !provedorEmail() || !pareceEmail(login)) return null;
  const usuario = await coreDb.usuario.findUnique({
    where: { email: login },
    include: usuarioComVinculos.usuario.include,
  });
  if (!usuario || usuario.status !== "ATIVO" || usuario.roleGlobal || usuario.empresas.length === 0)
    return null;
  const { token } = await coreDb.$transaction(async (tx) => {
    const emitido = await emitirToken(
      tx,
      { usuarioId: usuario.id, finalidade: "REDEFINICAO", validadeMs: VALIDADE_LINK.solicitacao, criadoPor: null },
      agora,
    );
    for (const vinculo of usuario.empresas)
      await registrarAuditoria(
        tx,
        {
          usuarioId: usuario.id,
          papel: CARGOS.includes(vinculo.cargo as Cargo) ? (vinculo.cargo as Cargo) : "SISTEMA",
          ...origem,
        },
        { acao: "SENHA_REDEFINICAO_SOLICITADA", empresaId: vinculo.empresaId, entidade: "Usuario", entidadeId: usuario.id },
      );
    return emitido;
  });
  return {
    para: login,
    categoria: "senha",
    assunto: "Redefinição de senha do PDV Comércio",
    texto: [
      `Olá, ${usuario.nome}.`,
      "",
      "Recebemos um pedido para redefinir a senha do seu acesso ao PDV Comércio.",
      `Para criar uma senha nova, abra o link abaixo em até ${VALIDADE_LINK.solicitacao / 60_000} minutos:`,
      linkDeSenha(base, token),
      "",
      "O link só pode ser usado uma vez. Se você não pediu a troca, ignore esta mensagem: sua senha atual continua valendo.",
    ].join("\n"),
  };
}
