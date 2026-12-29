/**
 * Links de senha de uso único: convite de primeiro acesso e redefinição.
 *
 * O token (32 bytes aleatórios, base64url) só existe no link entregue à pessoa;
 * o banco guarda apenas o SHA-256. Emitir um link novo apaga os anteriores do
 * usuário. O consumo é atômico (updateMany condicionado a "não usado e não
 * expirado"): dois envios simultâneos do mesmo link não valem duas vezes. Depois
 * da troca, todas as sessões do usuário são encerradas.
 *
 * Contas do painel (SUPER_ADMIN) não usam estes links: a senha delas é
 * redefinida pelo terminal (npm run admin:create).
 */
import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { coreDb } from "@/lib/db-core";
import { pareceEmail, provedorEmail, type MensagemEmail } from "@/lib/email";
import { hashPassword } from "@/lib/password";
import { registrarAuditoria, SISTEMA } from "@/lib/plataforma/auditoria";
import { chaveLimite } from "@/lib/plataforma/limites";
import { loginDaLoja, vinculosDoLogin } from "@/lib/plataforma/login-loja";
import { AccessError, CARGOS, type Cargo } from "@/lib/tenant-context";

export type FinalidadeToken = "REDEFINICAO" | "CONVITE";

export const VALIDADE_LINK = {
  /** Pedido público em "Esqueci minha senha", enviado por e-mail. */
  solicitacao: 30 * 60_000,
  /** Link gerado pelo administrador da loja para um funcionário. */
  administrador: 24 * 3_600_000,
  /** Convite de primeiro acesso de um funcionário novo. */
  convite: 72 * 3_600_000,
  /** Link emitido pela plataforma no terminal, entregue na hora à pessoa. */
  terminal: 60 * 60_000,
} as const;

/** Autor dos links emitidos pelo terminal; não é o id de nenhum usuário. */
const TERMINAL = "TERMINAL";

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

/**
 * Trava a linha da conta até o fim da transação (PostgreSQL); no SQLite a escrita já
 * é serializada. Quem emite ou usa um link, troca a senha ou mexe nas sessões trava
 * a conta ANTES de tocar em links e sessões. Ordem única, sem impasse: empresa,
 * conta, vínculo, links e sessões.
 */
export async function travarConta(tx: Prisma.TransactionClient, usuarioId: string) {
  await tx.usuario.updateMany({ where: { id: usuarioId }, data: { updatedAt: new Date() } });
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
  // Sem a trava, duas emissões simultâneas não veem o link uma da outra e as duas valem.
  await travarConta(tx, entrada.usuarioId);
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
  email: string;
  status: string;
  roleGlobal: string | null;
  empresas: { empresaId: string; cargo: string }[];
};
/**
 * Um administrador pode ter guardado o link que gerou. Por isso ele só vale se for
 * de um login da loja e se quem o gerou ainda administra essa loja. Versões antigas
 * também mostravam links de contas da plataforma: esses não valem mais.
 */
async function autorPermitido(
  db: Pick<Prisma.TransactionClient, "usuarioEmpresa">,
  { criadoPor, usuario }: { criadoPor: string | null; usuario: UsuarioDoToken },
) {
  if (!criadoPor || criadoPor === TERMINAL) return true;
  const loja = usuario.empresas.find((v) => loginDaLoja(usuario.email, v.empresaId));
  if (!loja) return false;
  const autor = await db.usuarioEmpresa.findFirst({
    where: {
      usuarioId: criadoPor,
      empresaId: loja.empresaId,
      ativo: true,
      cargo: "ADMINISTRADOR",
      usuario: { status: "ATIVO" },
    },
    select: { id: true },
  });
  return autor !== null;
}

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
  if (!registro || !utilizavel(registro, agora) || !(await autorPermitido(coreDb, registro))) return null;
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
    const onde = { tokenHash: hashToken(entrada.token) };
    const alvo = await tx.tokenRedefinicaoSenha.findUnique({ where: onde, select: { usuarioId: true } });
    if (!alvo) throw linkInvalido();
    // O link e a conta são lidos depois da trava: valem as mudanças já confirmadas.
    await travarConta(tx, alvo.usuarioId);
    const registro = await tx.tokenRedefinicaoSenha.findUnique({ where: onde, include: usuarioComVinculos });
    if (!registro || !utilizavel(registro, agora) || !(await autorPermitido(tx, registro))) throw linkInvalido();
    validarNovaSenha(entrada.senha, registro.usuario.email);
    const { count } = await tx.tokenRedefinicaoSenha.updateMany({
      where: { id: registro.id, usadoEm: null, expiraEm: { gt: agora } },
      data: { usadoEm: agora },
    });
    if (count !== 1) throw linkInvalido();
    const usuarioId = registro.usuarioId;
    await tx.usuario.update({ where: { id: usuarioId }, data: { senhaHash } });
    const abertas = { usuarioId, revogadaEm: null, expiraEm: { gt: agora } };
    const sessoes = await tx.sessaoUsuario.findMany({ where: abertas, select: { empresaId: true } });
    await tx.sessaoUsuario.updateMany({ where: abertas, data: { revogadaEm: agora } });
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
    const via = !registro.criadoPor ? "e-mail" : registro.criadoPor === TERMINAL ? "terminal" : "link do administrador";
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
          // Só as desta empresa: o registro dela não indica acesso a outra.
          detalhes: { via, sessoesEncerradas: sessoes.filter((s) => s.empresaId === vinculo.empresaId).length },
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

const contaComEmpresas = {
  empresas: {
    include: { empresa: { select: { nome: true, status: true } } },
    orderBy: { createdAt: "asc" },
  },
} as const;
type ContaComEmpresas = Prisma.UsuarioGetPayload<{ include: typeof contaComEmpresas }>;

const vinculoAtivo = (v: ContaComEmpresas["empresas"][number]) => v.ativo && v.empresa.status === "ATIVA";

/** Acessos que o login abre hoje; mais de um faz a entrada ser recusada. */
const acessosAtivos = (usuario: ContaComEmpresas) =>
  vinculosDoLogin(usuario.email, usuario.empresas).filter(vinculoAtivo);

/** Mesmas condições que o link exige ao ser usado; aqui, com o motivo. */
function impedimentoDaConta(usuario: ContaComEmpresas) {
  if (usuario.roleGlobal)
    return "Conta do painel da plataforma: use npm run admin:create com ADMIN_RESET_EXISTING=true.";
  if (usuario.status !== "ATIVO") return "Conta bloqueada. Um link de senha não a desbloqueia.";
  if (!acessosAtivos(usuario).length) return "A pessoa não tem acesso ativo a nenhuma empresa ativa.";
  return null;
}

const contaNaoEncontrada = () =>
  new AccessError("Nenhuma conta com este login. Nada foi criado nem alterado.", 404);

/** Só leitura: o que quem opera o servidor confere antes de emitir o link. */
export async function contaParaRecuperacao(login: string) {
  const usuario = await coreDb.usuario.findUnique({
    where: { email: login.trim().toLowerCase() },
    include: contaComEmpresas,
  });
  if (!usuario) throw contaNaoEncontrada();
  const ultima = await coreDb.sessaoUsuario.findFirst({
    where: { usuarioId: usuario.id },
    orderBy: { criadaEm: "desc" },
    select: { criadaEm: true },
  });
  return {
    id: usuario.id,
    nome: usuario.nome,
    login: usuario.email,
    status: usuario.status,
    criadaEm: usuario.createdAt,
    ultimoAcesso: ultima?.criadaEm ?? null,
    empresas: usuario.empresas.map((v) => ({
      id: v.empresaId,
      nome: v.empresa.nome,
      cargo: v.cargo,
      ativa: vinculoAtivo(v),
    })),
    acessosAtivos: acessosAtivos(usuario).length,
    impedimento: impedimentoDaConta(usuario),
  };
}

/**
 * Recuperação pela plataforma, sem e-mail. Exige o login e o código da conta
 * mostrado na conferência: o link só sai para a conta que foi conferida.
 * Quem opera não conhece a senha; ela é definida pela pessoa ao abrir o link.
 */
export async function emitirLinkPeloTerminal(
  entrada: { login: string; conta: string; responsavel: string; motivo: string },
  base: string | null,
  agora = new Date(),
) {
  if (!base || !/^https?:\/\//.test(base))
    throw new AccessError("Configure APP_ORIGIN com o endereço completo, como https://app.exemplo.com.", 400);
  const [responsavel, motivo] = [entrada.responsavel.trim(), entrada.motivo.trim()];
  if (!responsavel || !motivo)
    throw new AccessError("Informe --responsavel e --motivo: os dois ficam na auditoria.", 400);
  if (responsavel.length > 200 || motivo.length > 200)
    throw new AccessError("Use até 200 caracteres em --responsavel e em --motivo.", 400);
  return coreDb.$transaction(async (tx) => {
    const usuario = await tx.usuario.findUnique({
      where: { email: entrada.login.trim().toLowerCase() },
      include: contaComEmpresas,
    });
    if (!usuario) throw contaNaoEncontrada();
    if (usuario.id !== entrada.conta.trim())
      throw new AccessError("O código não é o da conta deste login. Confira de novo; nada foi alterado.", 409);
    const impedimento = impedimentoDaConta(usuario);
    if (impedimento) throw new AccessError(impedimento, 409);
    const { token, expiraEm } = await emitirToken(
      tx,
      { usuarioId: usuario.id, finalidade: "REDEFINICAO", validadeMs: VALIDADE_LINK.terminal, criadoPor: TERMINAL },
      agora,
    );
    // Sem empresa: o registro é da plataforma e não pertence a nenhuma loja.
    await registrarAuditoria(tx, SISTEMA, {
      acao: "SENHA_LINK_TERMINAL",
      entidade: "Usuario",
      entidadeId: usuario.id,
      detalhes: { responsavel, motivo, expiraEm },
    });
    return { link: linkDeSenha(base, token), expiraEm };
  });
}
