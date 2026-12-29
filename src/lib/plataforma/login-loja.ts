/**
 * Logins criados pela loja terminam no código dela ("maria.k3x9fa"). É o que
 * separa, sem consultar outras empresas, os logins que a loja administra das
 * contas da plataforma.
 */
import { createHash } from "node:crypto";

/** Tamanhos de código em uso; os maiores só entram em caso de coincidência. */
export const TAMANHOS_CODIGO = [6, 12, 24];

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
