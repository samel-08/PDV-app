/**
 * Envio de e-mail desacoplado do provedor. Nesta versão só existe o provedor
 * SIMULADO: guarda as mensagens em memória (testes) e, fora de produção, grava
 * cada uma em work/emails/ para quem estiver testando abrir o link localmente.
 * Um provedor real (SMTP, SES, Resend...) entra implementando ProvedorEmail e
 * lendo as próprias credenciais do ambiente; nenhuma credencial fica no código.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { after } from "next/server";

export type CategoriaEmail = "senha" | "convite" | "assinatura";

export type MensagemEmail = {
  para: string;
  assunto: string;
  texto: string;
  categoria: CategoriaEmail;
  /**
   * Igual em todas as repetições da mesma mensagem. Um provedor real deve
   * repassá-la (cabeçalho ou parâmetro próprio) para descartar duplicatas.
   */
  chaveIdempotencia?: string;
};

export interface ProvedorEmail {
  readonly codigo: string;
  enviar(mensagem: MensagemEmail): Promise<void>;
}

const caixaSimulada: MensagemEmail[] = [];
const falhasSimuladas = new Set<string>();

/** Mensagens enviadas pelo provedor simulado neste processo (para testes). */
export function caixaDeSaidaSimulada(): readonly MensagemEmail[] {
  return caixaSimulada;
}
export function limparCaixaDeSaidaSimulada() {
  caixaSimulada.length = 0;
}
/** O provedor simulado passa a falhar só para estes endereços (para testes). */
export function simularFalhaPara(...destinatarios: string[]) {
  falhasSimuladas.clear();
  for (const d of destinatarios) falhasSimuladas.add(d);
}

const provedorSimulado: ProvedorEmail = {
  codigo: "SIMULADO",
  async enviar(mensagem) {
    if (falhasSimuladas.has(mensagem.para)) throw new Error("Falha simulada");
    caixaSimulada.push(mensagem);
    if (caixaSimulada.length > 200) caixaSimulada.shift();
    if (process.env.PDV_EMAIL_SIMULADO_ARQUIVO === "false") return;
    const pasta = resolve("work/emails");
    await mkdir(pasta, { recursive: true });
    const nome = `${new Date().toISOString().replace(/[:.]/g, "-")}-${mensagem.categoria}-${randomUUID().slice(0, 8)}.json`;
    await writeFile(join(pasta, nome), JSON.stringify(mensagem, null, 2), { mode: 0o600 });
  },
};

/**
 * Provedor configurado em PDV_EMAIL_PROVEDOR. O simulado nunca roda em produção:
 * ele grava links de senha em disco. Sem provedor, quem chama segue sem enviar.
 */
export function provedorEmail(env = process.env): ProvedorEmail | null {
  const codigo = env.PDV_EMAIL_PROVEDOR?.trim().toLowerCase();
  if (codigo === "simulado" && env.NODE_ENV !== "production") return provedorSimulado;
  return null;
}

/** Login que parece um endereço de e-mail entregável. */
export function pareceEmail(texto: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(texto);
}

/** Envia sem deixar a falha do provedor interromper o fluxo de quem chamou. */
export async function enviarEmail(mensagem: MensagemEmail): Promise<boolean> {
  const provedor = provedorEmail();
  if (!provedor) return false;
  try {
    await provedor.enviar(mensagem);
    return true;
  } catch (error) {
    console.error("Falha ao enviar e-mail", error instanceof Error ? error.name : "Erro");
    return false;
  }
}

/**
 * Prepara e envia depois da resposta HTTP: o tempo de resposta de rotas públicas
 * (como "Esqueci minha senha") não revela se a conta existe. Fora de uma
 * requisição do Next (testes, scripts), executa sem aguardar.
 */
export function enviarDepoisDaResposta(preparar: () => Promise<MensagemEmail | null>) {
  const tarefa = async () => {
    try {
      const mensagem = await preparar();
      if (mensagem) await enviarEmail(mensagem);
    } catch (error) {
      console.error("Falha ao preparar e-mail", error instanceof Error ? error.name : "Erro");
    }
  };
  try {
    after(tarefa);
  } catch {
    void tarefa();
  }
}
