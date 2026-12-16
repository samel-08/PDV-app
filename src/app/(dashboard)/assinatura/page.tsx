"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, CreditCard, QrCode, RefreshCw } from "lucide-react";
import { useRef } from "react";
import { useSession } from "@/components/session-gate";
import { useToast } from "@/contexts/toast-context";
import { formatarCentavos, formatDateTime } from "@/lib/format";

type Metodo = "PIX" | "CARTAO";
type Cobranca = {
  id: string;
  plano: string;
  provider: string;
  metodo: Metodo | null;
  status: "PENDENTE" | "PAGO" | "CANCELADO" | "EXPIRADO" | "ESTORNADO";
  valorCentavos: number;
  vencimento: string | null;
  pagoEm: string | null;
  diasConcedidos: number | null;
  checkoutUrl: string | null;
  pixCopiaECola: string | null;
  criadaEm: string;
};
type Resumo = {
  situacao: { estado: string; mensagem: string; expiraEm: string | null; restrita: boolean } | null;
  plano: { nome: string; duracaoDias: number; valorCentavos: number | null } | null;
  checkoutDisponivel: boolean;
  provedor: { codigo: string; metodos: Metodo[] } | null;
  simulador: boolean;
  cobrancas: Cobranca[];
};

const STATUS: Record<Cobranca["status"], { rotulo: string; classe: string }> = {
  PENDENTE: { rotulo: "Aguardando pagamento", classe: "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200" },
  PAGO: { rotulo: "Pago", classe: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200" },
  CANCELADO: { rotulo: "Cancelado", classe: "bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200" },
  EXPIRADO: { rotulo: "Expirado", classe: "bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200" },
  ESTORNADO: { rotulo: "Estornado", classe: "bg-red-100 text-red-900 dark:bg-red-950/60 dark:text-red-200" },
};

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  const corpo = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(corpo.error ?? "Não foi possível concluir a operação.");
  return corpo as T;
}

function novaChave() {
  return crypto.randomUUID().replace(/-/g, "");
}

const botao =
  "inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50";

export default function AssinaturaPage() {
  const session = useSession();
  const toast = useToast();
  const client = useQueryClient();
  // Uma chave por intenção: cliques repetidos reaproveitam a mesma cobrança.
  const chaves = useRef<Partial<Record<Metodo, string>>>({});
  const resumo = useQuery({
    queryKey: ["assinatura"],
    queryFn: () => api<Resumo>("/api/assinatura"),
    enabled: session?.cargo === "ADMINISTRADOR",
    // Acompanha o status enquanto houver cobrança pendente (confirmação vem do provedor).
    refetchInterval: (q) =>
      q.state.data?.cobrancas.some((c) => c.status === "PENDENTE") ? 5000 : false,
  });
  const pagar = useMutation({
    mutationFn: (metodo: Metodo) => {
      chaves.current[metodo] ??= novaChave();
      return api<{ id: string }>("/api/assinatura/checkout", {
        method: "POST",
        body: JSON.stringify({ metodo, chaveIdempotencia: chaves.current[metodo] }),
      });
    },
    onSuccess: () => void client.invalidateQueries({ queryKey: ["assinatura"] }),
    onError: (e: Error) => toast.push("error", e.message),
  });
  const simular = useMutation({
    mutationFn: (entrada: { cobrancaId: string; acao: "aprovar" | "recusar" | "expirar" | "estornar" }) =>
      api<{ resultado: string }>("/api/assinatura/simulador", {
        method: "POST",
        body: JSON.stringify(entrada),
      }),
    onSuccess: () => {
      chaves.current = {};
      toast.push("success", "Evento do provedor simulado processado.");
      // A situação exibida aqui é recalculada pelo servidor a cada consulta.
      void client.invalidateQueries({ queryKey: ["assinatura"] });
    },
    onError: (e: Error) => toast.push("error", e.message),
  });

  if (session && session.cargo !== "ADMINISTRADOR")
    return (
      <p className="rounded-2xl border border-zinc-200 bg-white p-6 text-sm text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400">
        Somente o administrador da empresa gerencia a assinatura.
      </p>
    );

  const dados = resumo.data;
  const pendentes = dados?.cobrancas.filter((c) => c.status === "PENDENTE") ?? [];

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Assinatura</h1>
          <p className="text-sm text-zinc-500">Mensalidade do PDV Comércio. Pagamentos das suas vendas não passam por aqui.</p>
        </div>
        <button
          type="button"
          onClick={() => void resumo.refetch()}
          className={`${botao} border border-zinc-200 bg-white hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950 dark:hover:bg-zinc-900`}
        >
          <RefreshCw className={`h-4 w-4 ${resumo.isFetching ? "animate-spin" : ""}`} aria-hidden />
          Atualizar
        </button>
      </header>

      {resumo.isError ? (
        <p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-900 dark:bg-red-950/40 dark:text-red-100">
          {(resumo.error as Error).message}
        </p>
      ) : null}

      <section className="grid gap-4 sm:grid-cols-3" aria-busy={resumo.isLoading}>
        <div className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">Plano</p>
          <p className="mt-1 text-lg font-semibold">{dados?.plano?.nome ?? "—"}</p>
          <p className="text-sm text-zinc-500">
            {dados?.plano?.valorCentavos ? `${formatarCentavos(dados.plano.valorCentavos)} a cada ${dados.plano.duracaoDias} dias` : "Valor não definido"}
          </p>
        </div>
        <div className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">Situação</p>
          <p className="mt-1 text-lg font-semibold" data-estado-licenca={dados?.situacao?.estado}>
            {dados?.situacao?.estado?.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase()) ?? "—"}
          </p>
          <p className="text-sm text-zinc-500">{dados?.situacao?.mensagem || "Tudo em dia."}</p>
        </div>
        <div className="rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">Válida até</p>
          <p className="mt-1 text-lg font-semibold">{dados?.situacao?.expiraEm ? formatDateTime(dados.situacao.expiraEm) : "—"}</p>
          <p className="text-sm text-zinc-500">A renovação é aplicada quando o provedor confirma o pagamento.</p>
        </div>
      </section>

      <section className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
        <div>
          <h2 className="text-base font-semibold">Pagar mensalidade</h2>
          {dados && !dados.checkoutDisponivel ? (
            <p className="text-sm text-zinc-500">Pagamento online indisponível para o seu plano no momento. Fale com o suporte.</p>
          ) : (
            <p className="text-sm text-zinc-500">
              Escolha a forma de pagamento. O cartão é digitado somente na página segura do provedor; o PDV nunca recebe esses dados.
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-3">
          {dados?.provedor?.metodos.includes("PIX") ? (
            <button
              type="button"
              disabled={!dados.checkoutDisponivel || pagar.isPending}
              onClick={() => pagar.mutate("PIX")}
              className={`${botao} bg-emerald-600 text-white hover:bg-emerald-700`}
            >
              <QrCode className="h-4 w-4" aria-hidden /> Pagar com Pix
            </button>
          ) : null}
          {dados?.provedor?.metodos.includes("CARTAO") ? (
            <button
              type="button"
              disabled={!dados.checkoutDisponivel || pagar.isPending}
              onClick={() => pagar.mutate("CARTAO")}
              className={`${botao} border border-zinc-200 bg-white hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950 dark:hover:bg-zinc-900`}
            >
              <CreditCard className="h-4 w-4" aria-hidden /> Pagar com cartão
            </button>
          ) : null}
        </div>

        {pendentes.map((c) => (
          <div key={c.id} className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/60 p-4 dark:border-amber-900/50 dark:bg-amber-950/20" aria-live="polite">
            <p className="text-sm font-medium">
              {c.metodo === "CARTAO" ? "Cartão" : "Pix"} · {formatarCentavos(c.valorCentavos)} · aguardando confirmação do provedor
              {c.vencimento ? ` (válido até ${formatDateTime(c.vencimento)})` : ""}
            </p>
            {c.pixCopiaECola ? (
              <div className="flex flex-wrap items-center gap-2">
                <code className="max-w-full flex-1 break-all rounded-lg bg-white px-3 py-2 text-xs dark:bg-zinc-900">{c.pixCopiaECola}</code>
                <button
                  type="button"
                  onClick={() => void navigator.clipboard?.writeText(c.pixCopiaECola ?? "").then(() => toast.push("success", "Código Pix copiado."))}
                  className={`${botao} border border-zinc-200 bg-white px-3 py-2 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950`}
                >
                  <Copy className="h-4 w-4" aria-hidden /> Copiar
                </button>
              </div>
            ) : null}
            {c.checkoutUrl ? (
              <a href={c.checkoutUrl} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-emerald-700 underline dark:text-emerald-400">
                Abrir página de pagamento do provedor
              </a>
            ) : c.metodo === "CARTAO" ? (
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                Ambiente simulado: em produção, este botão leva à página de pagamento do provedor.
              </p>
            ) : null}
            {dados?.simulador && c.provider === "SIMULADO" ? (
              <div className="flex flex-wrap items-center gap-2 border-t border-amber-200 pt-3 dark:border-amber-900/50">
                <span className="text-xs font-medium uppercase tracking-wide text-amber-800 dark:text-amber-300">Simulador do provedor (teste)</span>
                {(["aprovar", "recusar", "expirar"] as const).map((acao) => (
                  <button
                    key={acao}
                    type="button"
                    disabled={simular.isPending}
                    onClick={() => simular.mutate({ cobrancaId: c.id, acao })}
                    className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium capitalize hover:bg-amber-100 dark:border-amber-800 dark:bg-zinc-950 dark:hover:bg-amber-950/40"
                  >
                    {acao}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ))}
      </section>

      <section className="overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <h2 className="border-b border-zinc-100 px-5 py-3 text-base font-semibold dark:border-zinc-900">Cobranças</h2>
        {dados?.cobrancas.length ? (
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-zinc-500">
              <tr>
                <th className="px-5 py-2 font-medium">Criada em</th>
                <th className="px-5 py-2 font-medium">Forma</th>
                <th className="px-5 py-2 font-medium">Valor</th>
                <th className="px-5 py-2 font-medium">Status</th>
                <th className="px-5 py-2 font-medium"><span className="sr-only">Ações</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-900">
              {dados.cobrancas.map((c) => (
                <tr key={c.id} data-status-cobranca={c.status}>
                  <td className="px-5 py-2.5">{formatDateTime(c.criadaEm)}</td>
                  <td className="px-5 py-2.5">{c.metodo === "CARTAO" ? "Cartão" : c.metodo === "PIX" ? "Pix" : "—"}</td>
                  <td className="px-5 py-2.5 tabular-nums">{formatarCentavos(c.valorCentavos)}</td>
                  <td className="px-5 py-2.5">
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS[c.status]?.classe ?? ""}`}>{STATUS[c.status]?.rotulo ?? c.status}</span>
                  </td>
                  <td className="px-5 py-2.5 text-right">
                    {dados.simulador && c.provider === "SIMULADO" && c.status === "PAGO" ? (
                      <button
                        type="button"
                        disabled={simular.isPending}
                        onClick={() => simular.mutate({ cobrancaId: c.id, acao: "estornar" })}
                        className="text-xs font-medium text-red-700 underline-offset-2 hover:underline dark:text-red-400"
                      >
                        Simular estorno
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="px-5 py-6 text-sm text-zinc-500">{resumo.isLoading ? "Carregando…" : "Nenhuma cobrança ainda."}</p>
        )}
      </section>
    </div>
  );
}
