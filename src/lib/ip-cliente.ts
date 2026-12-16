/**
 * Endereço do cliente para limites de tentativas e auditoria.
 *
 * O Next.js só preenche X-Forwarded-For com o endereço da conexão quando o
 * cabeçalho não veio na requisição; o proxy reverso (Nginx, Caddy, balanceador)
 * acrescenta o endereço que ele viu ao FINAL da lista. Por isso o valor confiável
 * é o N-ésimo a partir da direita, com N = PDV_PROXIES_CONFIAVEIS (padrão 1).
 * Os itens à esquerda são informados pelo próprio cliente e podem ser forjados.
 * Com PDV_PROXIES_CONFIAVEIS=0 nenhum endereço é considerado confiável.
 */
export function proxiesConfiaveis(env: NodeJS.ProcessEnv = process.env) {
  const valor = Number.parseInt(env.PDV_PROXIES_CONFIAVEIS ?? "1", 10);
  return Number.isInteger(valor) && valor >= 0 && valor <= 5 ? valor : 1;
}

export function ipCliente(req: Request, env: NodeJS.ProcessEnv = process.env): string | null {
  const proxies = proxiesConfiaveis(env);
  if (proxies === 0) return null;
  const lista = (req.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((parte) => parte.trim())
    .filter(Boolean);
  const ip = lista[lista.length - proxies] ?? lista[0];
  return ip && ip.length <= 64 && /^[0-9a-fA-F:.]+$/.test(ip) ? ip : null;
}
