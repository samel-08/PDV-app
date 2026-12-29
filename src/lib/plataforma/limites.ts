/**
 * Limites de tentativas em janela fixa, guardados na tabela LoginThrottle: valem
 * para todas as instâncias do servidor e funcionam igual em SQLite e PostgreSQL.
 * As chaves são SHA-256 de "escopo + valor", então logins e IPs não ficam
 * legíveis no banco.
 */
import { createHash } from "node:crypto";
import { coreDb } from "@/lib/db-core";

export type RegraLimite = { chave: string; maximo: number; janelaMs: number };

const QUINZE_MIN = 15 * 60_000;
/** Linhas mais antigas que isto pertencem a janelas já encerradas em qualquer regra. */
const RETENCAO_MS = 24 * 3_600_000;

export function chaveLimite(escopo: string, valor: string) {
  return createHash("sha256").update(`${escopo}\u0000${valor}`).digest("hex");
}

/** Regras usadas pelas rotas. IP nulo (proxy não confiável) não gera regra por IP. */
export const LIMITES = {
  loginLoja: (login: string, ip: string | null) => [
    { chave: chaveLimite("login", login), maximo: 10, janelaMs: QUINZE_MIN },
    ...(ip ? [{ chave: chaveLimite("login-ip", ip), maximo: 50, janelaMs: QUINZE_MIN }] : []),
  ],
  loginPainel: (login: string, ip: string | null) => [
    { chave: chaveLimite("admin", login), maximo: 5, janelaMs: QUINZE_MIN },
    ...(ip ? [{ chave: chaveLimite("admin-ip", ip), maximo: 20, janelaMs: QUINZE_MIN }] : []),
  ],
  segundoFator: (usuarioId: string) => [
    { chave: chaveLimite("2fa", usuarioId), maximo: 5, janelaMs: QUINZE_MIN },
  ],
  solicitarSenha: (login: string, ip: string | null) => [
    { chave: chaveLimite("senha", login), maximo: 3, janelaMs: QUINZE_MIN },
    ...(ip ? [{ chave: chaveLimite("senha-ip", ip), maximo: 10, janelaMs: QUINZE_MIN }] : []),
  ],
  usarLinkSenha: (ip: string | null) =>
    ip ? [{ chave: chaveLimite("link-ip", ip), maximo: 30, janelaMs: QUINZE_MIN }] : [],
  gerarLinkSenha: (empresaId: string, vinculoId: string) => [
    { chave: chaveLimite("gerar-link", `${empresaId}:${vinculoId}`), maximo: 10, janelaMs: QUINZE_MIN },
  ],
  trocarSenha: (usuarioId: string) => [
    { chave: chaveLimite("troca", usuarioId), maximo: 5, janelaMs: QUINZE_MIN },
  ],
} satisfies Record<string, (...args: never[]) => RegraLimite[]>;

async function contar(regra: RegraLimite, agora: Date) {
  let linha;
  try {
    linha = await coreDb.loginThrottle.upsert({
      where: { id: regra.chave },
      create: { id: regra.chave, tentativas: 1, janelaEm: agora },
      update: { tentativas: { increment: 1 } },
    });
  } catch (error) {
    // Duas primeiras tentativas simultâneas: a segunda encontra a linha criada.
    if ((error as { code?: string }).code !== "P2002") throw error;
    linha = await coreDb.loginThrottle.update({
      where: { id: regra.chave },
      data: { tentativas: { increment: 1 } },
    });
  }
  if (agora.getTime() - linha.janelaEm.getTime() < regra.janelaMs) return linha;
  // Janela encerrada: recomeça. A condição em janelaEm impede apagar a contagem
  // de uma janela nova aberta por uma requisição concorrente.
  const { count } = await coreDb.loginThrottle.updateMany({
    where: { id: regra.chave, janelaEm: linha.janelaEm },
    data: { tentativas: 1, janelaEm: agora },
  });
  if (count === 1) return { tentativas: 1, janelaEm: agora };
  return (
    (await coreDb.loginThrottle.findUnique({ where: { id: regra.chave } })) ?? {
      tentativas: 1,
      janelaEm: agora,
    }
  );
}

/**
 * Conta uma tentativa em cada regra. Bloqueia quando qualquer uma passou do
 * máximo e informa em quantos segundos a janela mais longa se encerra.
 */
export async function registrarTentativa(regras: RegraLimite[], agora = new Date()) {
  await coreDb.loginThrottle.deleteMany({
    where: { janelaEm: { lt: new Date(agora.getTime() - RETENCAO_MS) } },
  });
  let esperaMs = 0;
  for (const regra of regras) {
    const linha = await contar(regra, agora);
    if (linha.tentativas > regra.maximo)
      esperaMs = Math.max(esperaMs, linha.janelaEm.getTime() + regra.janelaMs - agora.getTime());
  }
  return { bloqueado: esperaMs > 0, retryAfterSec: Math.max(1, Math.ceil(esperaMs / 1000)) };
}

/** Zera as regras informadas (por exemplo, a conta após um login correto). */
export async function limparTentativas(regras: RegraLimite[]) {
  if (regras.length === 0) return;
  await coreDb.loginThrottle.deleteMany({ where: { id: { in: regras.map((r) => r.chave) } } });
}
