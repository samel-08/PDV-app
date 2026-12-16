"use client";

/** Cliente do painel: JSON, mensagens do servidor e volta ao login em 401. */
export async function adminApi<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = await response.json().catch(() => ({}));
  if (response.status === 401) {
    window.location.replace("/admin/login");
    throw new Error(body.error ?? "Sessão do painel encerrada.");
  }
  // Verificação em duas etapas obrigatória e ainda não ativada: vai para o cadastro.
  if (body.codigo === "SEGUNDO_FATOR_PENDENTE" && window.location.pathname !== "/admin/seguranca")
    window.location.replace("/admin/seguranca");
  if (!response.ok) throw new Error(body.error ?? "Não foi possível concluir a operação.");
  return body as T;
}

export type Situacao = {
  estado:
    | "SEM_LICENCA"
    | "ATIVA"
    | "A_VENCER"
    | "EM_TOLERANCIA"
    | "VENCIDA"
    | "SUSPENSA"
    | "CANCELADA";
  restrita: boolean;
  expiraEm: string | null;
  bloqueioEm: string | null;
  diasRestantes: number | null;
  planoNome: string | null;
  mensagem: string;
};

export type Plano = {
  id: string;
  nome: string;
  descricao: string | null;
  duracaoDias: number;
  valorCentavos: number | null;
  ativo: boolean;
  _count?: { licencas: number };
};

const data = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});
const dataHora = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  dateStyle: "short",
  timeStyle: "short",
});
export const formatarData = (v: string | null) => (v ? data.format(new Date(v)) : "—");
export const formatarDataHora = (v: string | null) => (v ? dataHora.format(new Date(v)) : "—");

export const campo =
  "mt-1 w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-950";
export const rotulo = "text-xs font-medium text-zinc-600 dark:text-zinc-400";
export const botaoPrimario =
  "rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60";
export const botaoSecundario =
  "rounded-xl border border-zinc-200 px-3 py-2 text-xs font-semibold hover:bg-zinc-50 disabled:opacity-60 dark:border-zinc-800 dark:hover:bg-zinc-900";
export const cartao =
  "rounded-2xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-950";
