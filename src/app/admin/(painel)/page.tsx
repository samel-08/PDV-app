"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Plus } from "lucide-react";
import { useToast } from "@/contexts/toast-context";
import {
  adminApi,
  botaoPrimario,
  botaoSecundario,
  campo,
  cartao,
  formatarData,
  rotulo,
  type Plano,
  type Situacao,
} from "@/components/admin/admin-api";
import { SituacaoBadge } from "@/components/admin/situacao-badge";
import { formatarCentavos, reaisParaCentavos } from "@/lib/format";

type EmpresaLinha = {
  id: string;
  nome: string;
  cnpj: string | null;
  status: string;
  usuarios: number;
  plano: { nome: string } | null;
  situacao: Situacao;
};

const vazio = {
  nome: "",
  cnpj: "",
  email: "",
  telefone: "",
  adminNome: "",
  adminEmail: "",
  adminSenha: "",
  planoId: "",
  diasIniciais: "",
};

export default function AdminEmpresasPage() {
  const client = useQueryClient();
  const toast = useToast();
  const [novaAberta, setNovaAberta] = useState(false);
  const [form, setForm] = useState(vazio);
  const [plano, setPlano] = useState({ nome: "", duracaoDias: "30", descricao: "", valor: "" });
  const empresas = useQuery({
    queryKey: ["admin", "empresas"],
    queryFn: () => adminApi<EmpresaLinha[]>("/api/admin/empresas"),
  });
  const planos = useQuery({
    queryKey: ["admin", "planos"],
    queryFn: () => adminApi<Plano[]>("/api/admin/planos"),
  });
  const criarEmpresa = useMutation({
    mutationFn: () =>
      adminApi<{ empresaId: string }>("/api/admin/empresas", {
        method: "POST",
        body: JSON.stringify({
          ...form,
          diasIniciais: form.diasIniciais ? Number(form.diasIniciais) : undefined,
        }),
      }),
    onSuccess: () => {
      toast.push("success", "Empresa cadastrada com licença inicial.");
      setForm(vazio);
      setNovaAberta(false);
      void client.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e: Error) => toast.push("error", e.message),
  });
  const alterarPlano = useMutation({
    mutationFn: (entrada: { id: string; valorCentavos: number | null }) =>
      adminApi<Plano>(`/api/admin/planos/${entrada.id}`, {
        method: "PATCH",
        body: JSON.stringify({ valorCentavos: entrada.valorCentavos }),
      }),
    onSuccess: () => {
      toast.push("success", "Valor do plano atualizado.");
      void client.invalidateQueries({ queryKey: ["admin", "planos"] });
    },
    onError: (e: Error) => toast.push("error", e.message),
  });
  const criarPlano = useMutation({
    mutationFn: () =>
      adminApi<Plano>("/api/admin/planos", {
        method: "POST",
        body: JSON.stringify({
          nome: plano.nome,
          descricao: plano.descricao,
          duracaoDias: Number(plano.duracaoDias),
          valorCentavos: plano.valor ? reaisParaCentavos(plano.valor) : null,
        }),
      }),
    onSuccess: () => {
      toast.push("success", "Plano criado.");
      setPlano({ nome: "", duracaoDias: "30", descricao: "", valor: "" });
      void client.invalidateQueries({ queryKey: ["admin", "planos"] });
    },
    onError: (e: Error) => toast.push("error", e.message),
  });

  const lista = empresas.data ?? [];
  const contagem = (estados: Situacao["estado"][]) =>
    lista.filter((e) => estados.includes(e.situacao.estado)).length;
  const planosAtivos = (planos.data ?? []).filter((p) => p.ativo);
  const set = (k: keyof typeof vazio) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Empresas</h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Lojas cadastradas, situação da assinatura e vencimentos.
          </p>
        </div>
        <button type="button" className={`inline-flex items-center gap-1 ${botaoPrimario}`} onClick={() => setNovaAberta((v) => !v)}>
          <Plus className="h-4 w-4" /> Cadastrar empresa
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["Total", lista.length],
          ["Ativas", contagem(["ATIVA"])],
          ["A vencer / tolerância", contagem(["A_VENCER", "EM_TOLERANCIA"])],
          ["Restritas", lista.filter((e) => e.situacao.restrita).length],
        ].map(([titulo, valor]) => (
          <div key={titulo} className={cartao}>
            <div className="text-xs text-zinc-500">{titulo}</div>
            <div className="mt-1 text-2xl font-semibold tabular-nums">{valor}</div>
          </div>
        ))}
      </div>

      {novaAberta ? (
        <form
          className={`${cartao} grid gap-3 sm:grid-cols-2 lg:grid-cols-4`}
          onSubmit={(e) => {
            e.preventDefault();
            criarEmpresa.mutate();
          }}
        >
          <h2 className="text-sm font-semibold sm:col-span-2 lg:col-span-4">Nova empresa</h2>
          <label className="block lg:col-span-2"><span className={rotulo}>Nome da loja</span><input required minLength={2} className={campo} value={form.nome} onChange={set("nome")} /></label>
          <label className="block"><span className={rotulo}>CNPJ (opcional)</span><input className={campo} value={form.cnpj} onChange={set("cnpj")} /></label>
          <label className="block"><span className={rotulo}>Telefone (opcional)</span><input className={campo} value={form.telefone} onChange={set("telefone")} /></label>
          <label className="block lg:col-span-2"><span className={rotulo}>E-mail da loja (opcional)</span><input type="email" className={campo} value={form.email} onChange={set("email")} /></label>
          <label className="block"><span className={rotulo}>Plano</span>
            <select required className={campo} value={form.planoId} onChange={set("planoId")}>
              <option value="">Escolha</option>
              {planosAtivos.map((p) => <option key={p.id} value={p.id}>{p.nome} ({p.duracaoDias} dias)</option>)}
            </select>
          </label>
          <label className="block"><span className={rotulo}>Dias iniciais (padrão do plano)</span><input type="number" min={1} max={366} className={campo} value={form.diasIniciais} onChange={set("diasIniciais")} /></label>
          <h3 className="mt-2 text-xs font-semibold uppercase tracking-wide text-zinc-500 sm:col-span-2 lg:col-span-4">Administrador da loja</h3>
          <label className="block"><span className={rotulo}>Nome</span><input required minLength={2} className={campo} value={form.adminNome} onChange={set("adminNome")} /></label>
          <label className="block"><span className={rotulo}>Login ou e-mail</span><input required className={campo} autoComplete="off" value={form.adminEmail} onChange={set("adminEmail")} /></label>
          <label className="block lg:col-span-2"><span className={rotulo}>Senha inicial (12 a 256 caracteres)</span><input required type="password" minLength={12} maxLength={256} autoComplete="new-password" className={campo} value={form.adminSenha} onChange={set("adminSenha")} /></label>
          <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
            <button type="submit" disabled={criarEmpresa.isPending || !planosAtivos.length} className={botaoPrimario}>
              {criarEmpresa.isPending ? "Cadastrando..." : "Cadastrar"}
            </button>
            {!planosAtivos.length ? <p className="self-center text-xs text-amber-700 dark:text-amber-300">Crie um plano abaixo antes de cadastrar empresas.</p> : null}
          </div>
        </form>
      ) : null}

      <div className="overflow-x-auto rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="border-b border-zinc-200 text-left text-xs text-zinc-500 dark:border-zinc-800">
            <tr>
              <th className="px-4 py-3 font-medium">Empresa</th>
              <th className="px-4 py-3 font-medium">Plano</th>
              <th className="px-4 py-3 font-medium">Situação</th>
              <th className="px-4 py-3 font-medium">Vencimento</th>
              <th className="px-4 py-3 font-medium">Usuários</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {empresas.isLoading ? (
              <tr><td className="px-4 py-6 text-zinc-500" colSpan={6}>Carregando...</td></tr>
            ) : lista.length === 0 ? (
              <tr><td className="px-4 py-6 text-zinc-500" colSpan={6}>Nenhuma empresa cadastrada.</td></tr>
            ) : (
              lista.map((e) => (
                <tr key={e.id} className="border-b border-zinc-100 last:border-0 dark:border-zinc-900">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2 font-medium"><Building2 className="h-4 w-4 text-zinc-400" />{e.nome}</div>
                    <div className="text-xs text-zinc-500">{e.cnpj ?? e.id}{e.status !== "ATIVA" ? ` · empresa ${e.status.toLowerCase()}` : ""}</div>
                  </td>
                  <td className="px-4 py-3">{e.plano?.nome ?? "—"}</td>
                  <td className="px-4 py-3"><SituacaoBadge situacao={e.situacao} /></td>
                  <td className="px-4 py-3 tabular-nums">
                    {formatarData(e.situacao.expiraEm)}
                    {e.situacao.diasRestantes !== null && e.situacao.diasRestantes >= 0 ? (
                      <span className="ml-1 text-xs text-zinc-500">({e.situacao.diasRestantes} d)</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 tabular-nums">{e.usuarios}</td>
                  <td className="px-4 py-3 text-right">
                    <Link className={botaoSecundario} href={`/admin/empresas/${encodeURIComponent(e.id)}`}>Abrir</Link>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <section className={`${cartao} space-y-3`}>
        <div>
          <h2 className="text-sm font-semibold">Planos</h2>
          <p className="text-xs text-zinc-500">
            O plano define a duração da licença e a mensalidade cobrada no checkout do lojista. Sem valor, o lojista não consegue pagar online.
          </p>
        </div>
        <ul className="divide-y divide-zinc-100 text-sm dark:divide-zinc-900">
          {(planos.data ?? []).map((p) => (
            <li key={p.id} className="flex flex-wrap justify-between gap-2 py-2">
              <span className="font-medium">{p.nome}{p.ativo ? "" : " (inativo)"}</span>
              <span className="text-zinc-500">
                {p.duracaoDias} dias · {p.valorCentavos ? formatarCentavos(p.valorCentavos) : "sem valor"} · {p._count?.licencas ?? 0} licença(s)
                <button
                  type="button"
                  className="ml-3 text-emerald-700 underline-offset-2 hover:underline dark:text-emerald-400"
                  onClick={() => {
                    const atual = p.valorCentavos ? (p.valorCentavos / 100).toFixed(2).replace(".", ",") : "";
                    const novo = window.prompt(`Mensalidade do plano ${p.nome} (R$). Deixe vazio para retirar o valor.`, atual);
                    if (novo === null) return;
                    const centavos = novo.trim() ? reaisParaCentavos(novo) : null;
                    if (centavos !== null && (!Number.isInteger(centavos) || centavos < 100)) {
                      toast.push("error", "Informe um valor a partir de R$ 1,00.");
                      return;
                    }
                    alterarPlano.mutate({ id: p.id, valorCentavos: centavos });
                  }}
                >
                  Alterar valor
                </button>
              </span>
            </li>
          ))}
        </ul>
        <form
          className="grid gap-3 sm:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            criarPlano.mutate();
          }}
        >
          <label className="block"><span className={rotulo}>Nome</span><input required minLength={2} className={campo} value={plano.nome} onChange={(e) => setPlano({ ...plano, nome: e.target.value })} /></label>
          <label className="block"><span className={rotulo}>Duração (dias)</span><input required type="number" min={1} max={366} className={campo} value={plano.duracaoDias} onChange={(e) => setPlano({ ...plano, duracaoDias: e.target.value })} /></label>
          <label className="block"><span className={rotulo}>Descrição (opcional)</span><input className={campo} value={plano.descricao} onChange={(e) => setPlano({ ...plano, descricao: e.target.value })} /></label>
          <label className="block"><span className={rotulo}>Mensalidade em R$ (opcional)</span><input inputMode="decimal" placeholder="Ex.: 89,90" pattern="^\d{1,5}([.,]\d{1,2})?$" className={campo} value={plano.valor} onChange={(e) => setPlano({ ...plano, valor: e.target.value })} /></label>
          <div className="self-end"><button type="submit" disabled={criarPlano.isPending} className={botaoSecundario}>Criar plano</button></div>
        </form>
      </section>
    </div>
  );
}
