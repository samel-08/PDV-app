/**
 * Content-Security-Policy da interface (aplicada no middleware).
 *
 * - Scripts: só os que levam o nonce desta resposta. 'strict-dynamic' estende
 *   a confiança aos blocos que o Next carrega a partir deles; um script
 *   injetado no HTML (XSS) não executa, nem manipuladores inline (onclick=).
 * - Estilos inline continuam permitidos: atributos style do React e dos
 *   gráficos. Com nonce em style-src o navegador ignoraria 'unsafe-inline'.
 * - Imagens, fontes e conexões só da própria origem; sem plugins, sem <base>
 *   externo, sem formulários para fora e sem ser exibido dentro de frames.
 *
 * PDV_CSP=ativa (padrão) | relatorio (só registra no console do navegador) |
 * desligada (emergência). Código compatível com o Edge Runtime.
 */
export type ModoCsp = "ativa" | "relatorio" | "desligada";

export function modoCsp(env: Record<string, string | undefined> = process.env): ModoCsp {
  const valor = env.PDV_CSP?.trim().toLowerCase();
  if (valor === "relatorio" || valor === "report-only") return "relatorio";
  if (valor === "desligada" || valor === "false" || valor === "0") return "desligada";
  return "ativa";
}

export const CABECALHO_CSP = {
  ativa: "Content-Security-Policy",
  relatorio: "Content-Security-Policy-Report-Only",
} as const;

/** 144 bits aleatórios em Base64, novos a cada resposta. */
export function novoNonce() {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  let texto = "";
  for (const byte of bytes) texto += String.fromCharCode(byte);
  return btoa(texto);
}

/** Em desenvolvimento o Next precisa de eval (recarga rápida) e de WebSocket. */
export function politicaCsp(nonce: string, desenvolvimento = process.env.NODE_ENV !== "production") {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${desenvolvimento ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${desenvolvimento ? " ws: wss:" : ""}`,
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}
