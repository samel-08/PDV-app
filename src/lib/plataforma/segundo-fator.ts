/**
 * Verificação em duas etapas (TOTP, RFC 6238) do Super Admin.
 *
 * - Segredo de 160 bits, cifrado com AES-256-GCM. A chave é derivada de
 *   PDV_CHAVE_DADOS por HKDF-SHA256 e o id do usuário entra como dado
 *   associado: o segredo de uma conta não serve se copiado para outra.
 * - Códigos de 6 dígitos, passo de 30 s, tolerância de um passo para cada lado.
 *   O passo aceito fica gravado (ultimoPasso) com atualização condicional: o
 *   mesmo código não vale duas vezes, nem em requisições simultâneas.
 * - 10 códigos de recuperação de uso único (50 bits cada), guardados como
 *   HMAC-SHA256 com outra chave derivada do mesmo segredo de dados.
 *
 * Perdeu o aparelho e os códigos? Quem tem acesso ao servidor redefine a conta
 * pelo terminal (npm run admin:create com ADMIN_RESET_EXISTING=true), o que
 * também remove a verificação em duas etapas.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, randomInt } from "node:crypto";
import { coreDb } from "@/lib/db-core";
import { verifyPassword } from "@/lib/password";
import { registrarAuditoria, type Ator } from "@/lib/plataforma/auditoria";
import { LIMITES, limparTentativas, registrarTentativa } from "@/lib/plataforma/limites";
import { AccessError } from "@/lib/tenant-context";
import { base32, DIGITOS, PASSO_S, passoDoCodigo } from "@/lib/plataforma/totp";

export { base32, codigoTotp, passoDe, passoDoCodigo } from "@/lib/plataforma/totp";

const EMISSOR = "PDV Comércio";
export const TOTAL_CODIGOS_RECUPERACAO = 10;

/** Padrão: obrigatória em produção. PDV_ADMIN_2FA_OBRIGATORIO=true|false decide. */
export function segundoFatorObrigatorio(env: NodeJS.ProcessEnv = process.env) {
  const valor = env.PDV_ADMIN_2FA_OBRIGATORIO?.trim().toLowerCase();
  if (valor === "true" || valor === "1") return true;
  if (valor === "false" || valor === "0") return false;
  return env.NODE_ENV === "production";
}

export function chaveDeDadosConfigurada(env: NodeJS.ProcessEnv = process.env) {
  return (env.PDV_CHAVE_DADOS ?? "").length >= 32;
}

function chave(finalidade: string) {
  const segredo = process.env.PDV_CHAVE_DADOS ?? "";
  if (segredo.length < 32)
    throw new AccessError(
      "Configure PDV_CHAVE_DADOS (32 caracteres ou mais) no servidor para usar a verificação em duas etapas.",
      503,
      "CHAVE_DADOS_AUSENTE",
    );
  return Buffer.from(hkdfSync("sha256", segredo, "pdv-comercio", finalidade, 32));
}

function cifrar(segredo: Buffer, usuarioId: string) {
  const iv = randomBytes(12);
  const cifra = createCipheriv("aes-256-gcm", chave("totp-v1"), iv);
  cifra.setAAD(Buffer.from(usuarioId, "utf8"));
  const dados = Buffer.concat([cifra.update(segredo), cifra.final()]);
  return ["v1", iv, cifra.getAuthTag(), dados].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(":");
}

function decifrar(texto: string, usuarioId: string) {
  const [versao, iv, tag, dados] = texto.split(":");
  if (versao !== "v1" || !iv || !tag || !dados)
    throw new AccessError("Verificação em duas etapas em formato desconhecido.", 500);
  try {
    const decifra = createDecipheriv("aes-256-gcm", chave("totp-v1"), Buffer.from(iv, "base64url"));
    decifra.setAAD(Buffer.from(usuarioId, "utf8"));
    decifra.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decifra.update(Buffer.from(dados, "base64url")), decifra.final()]);
  } catch (error) {
    if (error instanceof AccessError) throw error;
    // Chave de dados trocada ou registro adulterado: a conta precisa ser redefinida no terminal.
    throw new AccessError(
      "Não foi possível ler a verificação em duas etapas desta conta. Redefina a conta pelo terminal do servidor.",
      500,
      "SEGUNDO_FATOR_ILEGIVEL",
    );
  }
}

const ALFABETO_RECUPERACAO = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
function novoCodigoRecuperacao() {
  const letras = Array.from({ length: 10 }, () => ALFABETO_RECUPERACAO[randomInt(32)]);
  return `${letras.slice(0, 5).join("")}-${letras.slice(5).join("")}`;
}
/** Maiúsculas, sem separadores; O vira 0 e I/L viram 1 (letras confundíveis). */
function normalizarRecuperacao(codigo: string) {
  return codigo.toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
}
function hashRecuperacao(codigo: string) {
  return createHmac("sha256", chave("recuperacao-v1")).update(normalizarRecuperacao(codigo)).digest("hex");
}

export async function estadoSegundoFator(usuarioId: string) {
  const [registro, restantes] = await Promise.all([
    coreDb.segundoFatorAdmin.findUnique({ where: { usuarioId }, select: { ativadoEm: true } }),
    coreDb.codigoRecuperacaoAdmin.count({ where: { usuarioId, usadoEm: null } }),
  ]);
  return {
    ativo: Boolean(registro?.ativadoEm),
    ativadoEm: registro?.ativadoEm ?? null,
    codigosRestantes: registro?.ativadoEm ? restantes : 0,
    obrigatorio: segundoFatorObrigatorio(),
    disponivel: chaveDeDadosConfigurada(),
  };
}

type Admin = Ator & { usuarioId: string; email: string; sessaoId: string };

/** Novo segredo pendente (substitui um cadastro não concluído). */
export async function iniciarCadastro(admin: Admin) {
  const atual = await coreDb.segundoFatorAdmin.findUnique({ where: { usuarioId: admin.usuarioId } });
  if (atual?.ativadoEm)
    throw new AccessError("A verificação em duas etapas já está ativa. Desative antes de cadastrar outro aparelho.", 409);
  const segredo = randomBytes(20);
  const segredoCifrado = cifrar(segredo, admin.usuarioId);
  await coreDb.segundoFatorAdmin.upsert({
    where: { usuarioId: admin.usuarioId },
    create: { usuarioId: admin.usuarioId, segredoCifrado },
    update: { segredoCifrado, ativadoEm: null, ultimoPasso: null },
  });
  const chaveTexto = base32(segredo);
  const rotulo = encodeURIComponent(`${EMISSOR}:${admin.email}`);
  return {
    segredo: chaveTexto,
    uri: `otpauth://totp/${rotulo}?secret=${chaveTexto}&issuer=${encodeURIComponent(EMISSOR)}&algorithm=SHA1&digits=${DIGITOS}&period=${PASSO_S}`,
  };
}

function gerarCodigosRecuperacao() {
  return Array.from({ length: TOTAL_CODIGOS_RECUPERACAO }, novoCodigoRecuperacao);
}

/** Confirma o primeiro código, ativa, gera os códigos de recuperação e encerra as outras sessões. */
export async function ativarSegundoFator(admin: Admin, codigo: string, agoraMs = Date.now()) {
  const pendente = await coreDb.segundoFatorAdmin.findUnique({ where: { usuarioId: admin.usuarioId } });
  if (!pendente || pendente.ativadoEm)
    throw new AccessError("Comece o cadastro do aplicativo autenticador novamente.", 409);
  const passo = passoDoCodigo(decifrar(pendente.segredoCifrado, admin.usuarioId), codigo, agoraMs);
  if (passo === null)
    throw new AccessError("Código incorreto. Confira o horário do celular e digite o código atual.", 400, "CODIGO_INVALIDO");
  const codigos = gerarCodigosRecuperacao();
  const agora = new Date(agoraMs);
  await coreDb.$transaction(async (tx) => {
    const { count } = await tx.segundoFatorAdmin.updateMany({
      where: { usuarioId: admin.usuarioId, ativadoEm: null, segredoCifrado: pendente.segredoCifrado },
      data: { ativadoEm: agora, ultimoPasso: passo },
    });
    if (count !== 1) throw new AccessError("O cadastro mudou ao mesmo tempo. Comece novamente.", 409);
    await tx.codigoRecuperacaoAdmin.deleteMany({ where: { usuarioId: admin.usuarioId } });
    await tx.codigoRecuperacaoAdmin.createMany({
      data: codigos.map((c) => ({ usuarioId: admin.usuarioId, codigoHash: hashRecuperacao(c) })),
    });
    const sessoes = await tx.sessaoAdmin.updateMany({
      where: { usuarioId: admin.usuarioId, revogadaEm: null, id: { not: admin.sessaoId } },
      data: { revogadaEm: agora },
    });
    await registrarAuditoria(tx, admin, {
      acao: "ADMIN_2FA_ATIVADO",
      entidade: "Usuario",
      entidadeId: admin.usuarioId,
      detalhes: { outrasSessoesEncerradas: sessoes.count },
    });
  });
  return { codigosRecuperacao: codigos };
}

/**
 * Confere o segundo fator: código do aplicativo (uma vez por passo) ou código
 * de recuperação (uma vez para sempre). Falha sempre com a mesma mensagem.
 */
export async function conferirSegundoFator(
  usuarioId: string,
  entrada: { codigo?: string; codigoRecuperacao?: string },
  agoraMs = Date.now(),
): Promise<{ metodo: "TOTP" | "RECUPERACAO"; codigosRestantes: number }> {
  const invalido = () => new AccessError("Código inválido ou já usado.", 401, "CODIGO_INVALIDO");
  // 5 tentativas em 15 minutos por conta, no login e nas ações do painel.
  const regras = LIMITES.segundoFator(usuarioId);
  const limite = await registrarTentativa(regras, new Date(agoraMs));
  if (limite.bloqueado)
    throw new AccessError("Muitas tentativas. Aguarde alguns minutos e tente de novo.", 429, "MUITAS_TENTATIVAS");
  const registro = await coreDb.segundoFatorAdmin.findUnique({ where: { usuarioId } });
  if (!registro?.ativadoEm) throw invalido();
  const restantes = () => coreDb.codigoRecuperacaoAdmin.count({ where: { usuarioId, usadoEm: null } });
  if (entrada.codigoRecuperacao) {
    const { count } = await coreDb.codigoRecuperacaoAdmin.updateMany({
      where: { usuarioId, codigoHash: hashRecuperacao(entrada.codigoRecuperacao), usadoEm: null },
      data: { usadoEm: new Date(agoraMs) },
    });
    if (count !== 1) throw invalido();
    await limparTentativas(regras);
    return { metodo: "RECUPERACAO", codigosRestantes: await restantes() };
  }
  const passo = passoDoCodigo(decifrar(registro.segredoCifrado, usuarioId), entrada.codigo ?? "", agoraMs);
  if (passo === null) throw invalido();
  // Só um uso por passo (e nunca um passo anterior ao último aceito).
  const { count } = await coreDb.segundoFatorAdmin.updateMany({
    where: { usuarioId, ativadoEm: { not: null }, OR: [{ ultimoPasso: null }, { ultimoPasso: { lt: passo } }] },
    data: { ultimoPasso: passo },
  });
  if (count !== 1) throw invalido();
  await limparTentativas(regras);
  return { metodo: "TOTP", codigosRestantes: await restantes() };
}

/** Troca os códigos de recuperação (os antigos deixam de valer). Exige o código do aplicativo. */
export async function regenerarCodigos(admin: Admin, codigo: string, agoraMs = Date.now()) {
  await conferirSegundoFator(admin.usuarioId, { codigo }, agoraMs);
  const codigos = gerarCodigosRecuperacao();
  await coreDb.$transaction(async (tx) => {
    await tx.codigoRecuperacaoAdmin.deleteMany({ where: { usuarioId: admin.usuarioId } });
    await tx.codigoRecuperacaoAdmin.createMany({
      data: codigos.map((c) => ({ usuarioId: admin.usuarioId, codigoHash: hashRecuperacao(c) })),
    });
    await registrarAuditoria(tx, admin, {
      acao: "ADMIN_2FA_CODIGOS_REGENERADOS",
      entidade: "Usuario",
      entidadeId: admin.usuarioId,
    });
  });
  return { codigosRecuperacao: codigos };
}

/** Desativa exigindo a senha e um segundo fator válido (aplicativo ou recuperação). */
export async function desativarSegundoFator(
  admin: Admin,
  entrada: { senha: string; codigo?: string; codigoRecuperacao?: string },
  agoraMs = Date.now(),
) {
  // A senha também tem limite: uma sessão roubada não serve para testar senhas.
  const regrasSenha = LIMITES.trocarSenha(admin.usuarioId);
  if ((await registrarTentativa(regrasSenha, new Date(agoraMs))).bloqueado)
    throw new AccessError("Muitas tentativas. Aguarde alguns minutos e tente de novo.", 429, "MUITAS_TENTATIVAS");
  const usuario = await coreDb.usuario.findUnique({ where: { id: admin.usuarioId }, select: { senhaHash: true } });
  if (!usuario || !(await verifyPassword(entrada.senha, usuario.senhaHash)))
    throw new AccessError("Senha incorreta.", 400, "SENHA_INCORRETA");
  await limparTentativas(regrasSenha);
  await conferirSegundoFator(admin.usuarioId, entrada, agoraMs);
  await coreDb.$transaction(async (tx) => {
    await tx.codigoRecuperacaoAdmin.deleteMany({ where: { usuarioId: admin.usuarioId } });
    await tx.segundoFatorAdmin.deleteMany({ where: { usuarioId: admin.usuarioId } });
    await registrarAuditoria(tx, admin, {
      acao: "ADMIN_2FA_DESATIVADO",
      entidade: "Usuario",
      entidadeId: admin.usuarioId,
    });
  });
  return estadoSegundoFator(admin.usuarioId);
}
