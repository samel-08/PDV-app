/**
 * TOTP (RFC 6238, HMAC-SHA1) e Base32 (RFC 4648): funções puras, sem banco,
 * testadas com os vetores oficiais.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const PASSO_S = 30;
export const DIGITOS = 6;
/** Passos aceitos para cada lado do atual (relógio do celular adiantado ou atrasado). */
const JANELA = 1;

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Base32 (RFC 4648) sem preenchimento, formato aceito pelos aplicativos autenticadores. */
export function base32(dados: Buffer) {
  let bits = 0;
  let valor = 0;
  let saida = "";
  for (const byte of dados) {
    valor = (valor << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      saida += BASE32[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) saida += BASE32[(valor << (5 - bits)) & 31];
  return saida;
}

export function codigoTotp(segredo: Buffer, passo: number, digitos = DIGITOS) {
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(passo));
  const hmac = createHmac("sha1", segredo).update(contador).digest();
  const inicio = hmac[hmac.length - 1] & 0x0f;
  const numero =
    ((hmac[inicio] & 0x7f) << 24) |
    (hmac[inicio + 1] << 16) |
    (hmac[inicio + 2] << 8) |
    hmac[inicio + 3];
  return String(numero % 10 ** digitos).padStart(digitos, "0");
}

export const passoDe = (agoraMs: number) => Math.floor(agoraMs / 1000 / PASSO_S);

/** Passo em que o código vale (janela de ±1), ou null. Compara em tempo constante. */
export function passoDoCodigo(segredo: Buffer, codigo: string, agoraMs = Date.now()) {
  if (!/^\d{6}$/.test(codigo)) return null;
  const atual = passoDe(agoraMs);
  let aceito: number | null = null;
  for (let d = -JANELA; d <= JANELA; d++) {
    const iguais = timingSafeEqual(Buffer.from(codigoTotp(segredo, atual + d)), Buffer.from(codigo));
    if (iguais && aceito === null) aceito = atual + d;
  }
  return aceito;
}
