/**
 * Funções puras de configuração sensível: IP do cliente atrás de proxies,
 * provedor de e-mail por ambiente, Content-Security-Policy e obrigatoriedade
 * do segundo fator.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { ipCliente, proxiesConfiaveis } from "../../src/lib/ip-cliente";
import { provedorEmail } from "../../src/lib/email";
import { modoCsp, novoNonce, politicaCsp } from "../../src/lib/csp";

const req = (xff?: string) => new Request("http://pdv.teste/", { headers: xff ? { "x-forwarded-for": xff } : {} });
const env = (valores: Record<string, string>) => valores as unknown as NodeJS.ProcessEnv;

test("IP do cliente: vale o endereço acrescentado pelos proxies confiáveis, não o informado pelo cliente", () => {
  // Um proxy (padrão): o cliente forja o primeiro item; o proxy acrescenta o real no fim.
  assert.equal(ipCliente(req("1.2.3.4, 203.0.113.9"), env({})), "203.0.113.9");
  assert.equal(ipCliente(req("203.0.113.9"), env({})), "203.0.113.9");
  // Dois proxies: o penúltimo é o que o primeiro proxy viu.
  assert.equal(ipCliente(req("1.2.3.4, 203.0.113.9, 10.0.0.2"), env({ PDV_PROXIES_CONFIAVEIS: "2" })), "203.0.113.9");
  // Sem proxy confiável: nenhum endereço é aceito (limites por IP desligados).
  assert.equal(ipCliente(req("203.0.113.9"), env({ PDV_PROXIES_CONFIAVEIS: "0" })), null);
  assert.equal(ipCliente(req(), env({})), null);
  // Lixo no cabeçalho não vira chave de limite.
  assert.equal(ipCliente(req("<script>, x"), env({})), null);
  assert.equal(ipCliente(req("2001:db8::1"), env({})), "2001:db8::1");
  // Valor inválido volta ao padrão seguro (1).
  assert.equal(proxiesConfiaveis(env({ PDV_PROXIES_CONFIAVEIS: "abc" })), 1);
  assert.equal(proxiesConfiaveis(env({ PDV_PROXIES_CONFIAVEIS: "9" })), 1);
});

test("e-mail: o provedor simulado nunca funciona em produção", () => {
  assert.equal(provedorEmail(env({ PDV_EMAIL_PROVEDOR: "simulado", NODE_ENV: "production" })), null);
  assert.equal(provedorEmail(env({ PDV_EMAIL_PROVEDOR: "simulado", NODE_ENV: "development" }))?.codigo, "SIMULADO");
  assert.equal(provedorEmail(env({ NODE_ENV: "development" })), null);
  assert.equal(provedorEmail(env({ PDV_EMAIL_PROVEDOR: "smtp", NODE_ENV: "production" })), null);
});

test("CSP: nonce aleatório, sem eval em produção e modo configurável", () => {
  const nonces = new Set(Array.from({ length: 50 }, novoNonce));
  assert.equal(nonces.size, 50);
  for (const nonce of nonces) assert.match(nonce, /^[A-Za-z0-9+/]{24}$/);
  const producao = politicaCsp("abc", false);
  assert.match(producao, /script-src 'self' 'nonce-abc' 'strict-dynamic';/);
  assert.doesNotMatch(producao, /unsafe-eval|ws:/);
  // Sem nonce em style-src: com nonce o navegador ignoraria 'unsafe-inline' e bloquearia os atributos style.
  assert.match(producao, /style-src 'self' 'unsafe-inline';/);
  for (const diretiva of ["object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"])
    assert.ok(producao.includes(diretiva), diretiva);
  assert.match(politicaCsp("abc", true), /'unsafe-eval'.*connect-src 'self' ws: wss:/);
  assert.equal(modoCsp({}), "ativa");
  assert.equal(modoCsp({ PDV_CSP: "relatorio" }), "relatorio");
  assert.equal(modoCsp({ PDV_CSP: "desligada" }), "desligada");
  assert.equal(modoCsp({ PDV_CSP: "qualquer" }), "ativa", "valor desconhecido mantém a política");
});

test("segundo fator: obrigatório em produção por padrão; a variável decide", async () => {
  // O módulo cria o cliente do banco ao ser importado (sem conectar); nenhuma consulta é feita aqui.
  process.env.DATABASE_URL ??= "file:./work/nao-usado.db";
  const { segundoFatorObrigatorio } = await import("../../src/lib/plataforma/segundo-fator");
  assert.equal(segundoFatorObrigatorio(env({ NODE_ENV: "production" })), true);
  assert.equal(segundoFatorObrigatorio(env({ NODE_ENV: "development" })), false);
  assert.equal(segundoFatorObrigatorio(env({ NODE_ENV: "production", PDV_ADMIN_2FA_OBRIGATORIO: "false" })), false);
  assert.equal(segundoFatorObrigatorio(env({ NODE_ENV: "development", PDV_ADMIN_2FA_OBRIGATORIO: "true" })), true);
});
