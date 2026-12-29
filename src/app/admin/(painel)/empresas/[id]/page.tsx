"use client";

import Link from "next/link";
import { use, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { useToast } from "@/contexts/toast-context";
import {
  adminApi,
  botaoPrimario,
  botaoSecundario,
  campo,
  cartao,
  formatarData,
  formatarDataHora,
  rotulo,
  type Plano,
  type Situacao,
} from "@/components/admin/admin-api";
import { SituacaoBadge } from "@/components/admin/situacao-badge";
import { reaisParaCentavos } from "@/lib/dinheiro";

type Detalhe = {
  id: string;
  nome: string;
  cnpj: string | null;
  email: string | null;
  telefone: string | null;
  status: string;
  createdAt: string;
  licenca: {
    id: string;
    status: string;
    inicioEm: string;
    expiraEm: string;
    motivoBloqueio: string | null;
    plano: { id: string; nome: string; duracaoDias: number };
  } | null;
  situacao: Situacao;
  usuarios: { id: string; nome: string; email: string; status: string; cargo: string; vinculoAtivo: boolean }[];
  cobrancas: {
    id: string;
    provider: string;
    providerRef: string | null;
    valor: string;
    status: string;
    vencimento: string | null;
    pagoEm: string | null;
    createdAt: string;
    plano: string;
  }[];
  auditoria: { id: string; acao: string; papel: string | null; autor: string | null; detalhes: string | null; createdAt: string }[];
  simulacaoPagamento: boolean;
};

export default function AdminEmpresaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const client = useQueryClient();
  const toast = useToast();
  const [dias, setDias] = useState("");
  const [motivo, setMotivo] = useState("");
  const [planoId, setPlanoId] = useState("");
  const [valor, setValor] = useState("");
  const detalhe = useQuery({
    queryKey: ["admin", "empresa", id],
    queryFn: () => adminApi<Detalhe>(`/api/admin/empresas/${encodeURIComponent(id)}`),
  });
  const planos = useQuery({
    queryKey: ["admin", "planos"],
    queryFn: () => adminApi<Plano[]>("/api/admin/planos"),
  });
  const atualizar = () => client.invalidateQueries({ queryKey: ["admin"] });
  const licenca = useMutation({
    mutationFn: (corpo: Record<string, unknown>) =>
      adminApi(`/api/admin/empresas/${encodeURIComponent(id)}/licenca`, {
        method: "POST",
        body: JSON.stringify(corpo),
      }),
    onSuccess: () => {
      toast.push("success", "Licença atualizada e registrada na auditoria.");
      setMotivo("");
      setDias("");
      void atualizar();
    },
    onError: (e: Error) => toast.push("error", e.message),
  });
  const cobranca = useMutation({
    mutationFn: async () => {
      const valorCentavos = reaisParaCentavos(valor);
      if (Number.isNaN(valorCentavos)) throw new Error("Informe um valor válido, como 99,90.");
      return adminApi(`/api/admin/empresas/${encodeURIComponent(id)}/cobrancas`, {
        method: "POST",
        body: JSON.stringify({ planoId: planoId || detalhe.data?.licenca?.plano.id, valorCentavos }),
      });
    },
    onSuccess: () => {
      toast.push("success", "Cobrança simulada criada.");
      setValor("");
      void atualizar();
    },
    onError: (e: Error) => toast.push("error", e.message),
  });
  const simular = useMutation({
    mutationFn: (cobrancaId: string) =>
      adminApi<{ resultado: string; licencaRenovada?: boolean }>(
        `/api/admin/cobrancas/${encodeURIComponent(cobrancaId)}/simular`,
        { method: "POST" },
      ),
    onSuccess: (r) => {
      toast.push(
        "success",
        r.licencaRenovada ? "Pagamento simulado: licença renovada." : `Resultado: ${r.resultado}`,
      );
      void atualizar();
    },
    onError: (e: Error) => toast.push("error", e.message),
  });

  if (detalhe.isLoading) return <p className="text-sm">Carregando empresa...</p>;
  if (detalhe.error || !detalhe.data)
    return <p className="text-sm text-red-700">{(detalhe.error as Error)?.message ?? "Empresa não encontrada."}</p>;
  const e = detalhe.data;
  const status = e.licenca?.status;
  const ocupado = licenca.isPending;
  const exigirMotivo = (acao: "suspender" | "cancelar") => {
    if (motivo.trim().length < 3) {
      toast.push("error", "Informe o motivo (mínimo 3 caracteres).");
      return;
    }
    if (acao === "cancelar" && !window.confirm("Cancelar a licença? Os dados da loja são preservados."))
      return;
    licenca.mutate({ acao, motivo });
  };

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin" className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:underline">
          <ArrowLeft className="h-3 w-3" /> Empresas
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{e.nome}</h1>
          <SituacaoBadge situacao={e.situacao} />
        </div>
        <p className="mt-1 text-xs text-zinc-500">
          ID {e.id}{e.cnpj ? ` · CNPJ ${e.cnpj}` : ""}{e.email ? ` · ${e.email}` : ""}{e.telefone ? ` · ${e.telefone}` : ""} · cadastro {formatarData(e.createdAt)}
          {e.status !== "ATIVA" ? ` · empresa ${e.status.toLowerCase()} (acesso bloqueado)` : ""}
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className={`${cartao} space-y-2 lg:col-span-1`}>
          <h2 className="text-sm font-semibold">Assinatura</h2>
          {e.licenca ? (
            <dl className="grid grid-cols-2 gap-y-1 text-sm">
              <dt className="text-zinc-500">Plano</dt><dd>{e.licenca.plano.nome}</dd>
              <dt className="text-zinc-500">Início</dt><dd>{formatarData(e.licenca.inicioEm)}</dd>
              <dt className="text-zinc-500">Vencimento</dt><dd>{formatarData(e.licenca.expiraEm)}</dd>
              <dt className="text-zinc-500">Bloqueio em</dt><dd>{formatarData(e.situacao.bloqueioEm)}</dd>
              <dt className="text-zinc-500">Status gravado</dt><dd>{e.licenca.status}</dd>
              {e.licenca.motivoBloqueio ? (<><dt className="text-zinc-500">Motivo</dt><dd>{e.licenca.motivoBloqueio}</dd></>) : null}
            </dl>
          ) : (
            <p className="text-sm text-zinc-500">Sem licença. Atribua um plano para iniciar.</p>
          )}
          {e.situacao.mensagem ? (
            <p className="rounded-xl bg-zinc-50 p-2 text-xs text-zinc-600 dark:bg-zinc-900 dark:text-zinc-300">
              Aviso exibido à loja: {e.situacao.mensagem}
            </p>
          ) : null}
        </section>

        <section className={`${cartao} space-y-4 lg:col-span-2`}>
          <h2 className="text-sm font-semibold">Ações da licença</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block">
              <span className={rotulo}>Plano</span>
              <select className={campo} value={planoId} onChange={(ev) => setPlanoId(ev.target.value)}>
                <option value="">{e.licenca ? `Atual: ${e.licenca.plano.nome}` : "Escolha"}</option>
                {(planos.data ?? []).filter((p) => p.ativo).map((p) => (
                  <option key={p.id} value={p.id}>{p.nome} ({p.duracaoDias} dias)</option>
                ))}
              </select>
            </label>
            <div className="self-end">
              <button type="button" disabled={ocupado || !planoId} className={botaoSecundario}
                onClick={() => licenca.mutate({ acao: "atribuir", planoId })}>
                {e.licenca ? "Alterar plano" : "Atribuir plano e iniciar"}
              </button>
            </div>
          </div>
          {e.licenca ? (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block">
                  <span className={rotulo}>Renovar por (dias)</span>
                  <input type="number" min={1} max={366} placeholder={String(e.licenca.plano.duracaoDias)} className={campo} value={dias} onChange={(ev) => setDias(ev.target.value)} />
                </label>
                <div className="self-end">
                  <button type="button" disabled={ocupado || status === "CANCELADA"} className={botaoPrimario}
                    onClick={() => licenca.mutate({ acao: "renovar", ...(dias ? { dias: Number(dias) } : {}) })}>
                    Renovar manualmente
                  </button>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block sm:col-span-2">
                  <span className={rotulo}>Motivo (obrigatório para suspender ou cancelar)</span>
                  <input className={campo} value={motivo} maxLength={300} onChange={(ev) => setMotivo(ev.target.value)} />
                </label>
                <div className="flex flex-wrap items-end gap-2">
                  {status === "ATIVA" || status === "VENCIDA" ? (
                    <button type="button" disabled={ocupado} className={botaoSecundario} onClick={() => exigirMotivo("suspender")}>Suspender</button>
                  ) : (
                    <button type="button" disabled={ocupado} className={botaoSecundario}
                      onClick={() => licenca.mutate({ acao: "reativar", ...(motivo.trim() ? { motivo } : {}) })}>Reativar</button>
                  )}
                  {status !== "CANCELADA" ? (
                    <button type="button" disabled={ocupado} className={`${botaoSecundario} text-red-700 dark:text-red-300`} onClick={() => exigirMotivo("cancelar")}>Cancelar</button>
                  ) : null}
                </div>
              </div>
              <p className="text-xs text-zinc-500">
                Renovação dentro da validade ou da tolerância soma ao vencimento atual; depois do bloqueio, conta a partir de hoje.
                Reativar não renova: uma licença vencida continua restrita até a renovação. Nenhuma ação apaga dados da loja.
              </p>
            </>
          ) : null}
        </section>
      </div>

      <section className={`${cartao} space-y-3`}>
        <div>
          <h2 className="text-sm font-semibold">Cobranças da mensalidade</h2>
          <p className="text-xs text-zinc-500">
            {e.simulacaoPagamento
              ? "Provedor SIMULADO: nenhum dinheiro é movimentado. A confirmação usa o mesmo processamento idempotente dos webhooks."
              : "Nenhum provedor habilitado. Para testes locais, defina PDV_PAGAMENTO_SIMULADO=true."}
          </p>
        </div>
        {e.simulacaoPagamento && e.licenca ? (
          <form className="flex flex-wrap items-end gap-3" onSubmit={(ev) => { ev.preventDefault(); cobranca.mutate(); }}>
            <label className="block">
              <span className={rotulo}>Valor (R$)</span>
              <input required inputMode="decimal" placeholder="0,00" className={campo} value={valor} onChange={(ev) => setValor(ev.target.value)} />
            </label>
            <button type="submit" disabled={cobranca.isPending} className={botaoSecundario}>Gerar cobrança simulada</button>
          </form>
        ) : null}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="text-left text-xs text-zinc-500">
              <tr><th className="py-2">Criada</th><th>Plano</th><th>Valor</th><th>Vencimento</th><th>Status</th><th>Provedor</th><th /></tr>
            </thead>
            <tbody>
              {e.cobrancas.length === 0 ? (
                <tr><td colSpan={7} className="py-3 text-zinc-500">Nenhuma cobrança.</td></tr>
              ) : e.cobrancas.map((c) => (
                <tr key={c.id} className="border-t border-zinc-100 dark:border-zinc-900">
                  <td className="py-2">{formatarDataHora(c.createdAt)}</td>
                  <td>{c.plano}</td>
                  <td className="tabular-nums">R$ {c.valor.replace(".", ",")}</td>
                  <td>{formatarData(c.vencimento)}</td>
                  <td>{c.status}{c.pagoEm ? ` em ${formatarData(c.pagoEm)}` : ""}</td>
                  <td className="text-xs">{c.provider}</td>
                  <td className="text-right">
                    {c.status === "PENDENTE" && c.provider === "SIMULADO" && e.simulacaoPagamento ? (
                      <button type="button" disabled={simular.isPending} className={botaoSecundario} onClick={() => simular.mutate(c.id)}>Simular pagamento</button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className={`${cartao} space-y-2`}>
          <h2 className="text-sm font-semibold">Usuários da loja</h2>
          <ul className="divide-y divide-zinc-100 text-sm dark:divide-zinc-900">
            {e.usuarios.map((u) => (
              <li key={u.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span><span className="font-medium">{u.nome}</span> <span className="text-xs text-zinc-500">{u.email}</span></span>
                <span className="text-xs text-zinc-500">{u.cargo.toLowerCase()}{u.vinculoAtivo && u.status === "ATIVO" ? "" : " · bloqueado"}</span>
              </li>
            ))}
          </ul>
        </section>
        <section className={`${cartao} space-y-2`}>
          <h2 className="text-sm font-semibold">Auditoria</h2>
          <ul className="max-h-96 divide-y divide-zinc-100 overflow-y-auto text-sm dark:divide-zinc-900">
            {e.auditoria.length === 0 ? <li className="py-2 text-zinc-500">Sem registros.</li> : e.auditoria.map((a) => (
              <li key={a.id} className="py-2">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-medium">{a.acao}</span>
                  <span className="text-xs text-zinc-500">{formatarDataHora(a.createdAt)} · {a.autor ?? a.papel ?? "—"}</span>
                </div>
                {a.detalhes ? <code className="mt-1 block break-all text-xs text-zinc-500">{a.detalhes}</code> : null}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
