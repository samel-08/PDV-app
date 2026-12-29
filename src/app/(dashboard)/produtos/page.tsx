"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Package, Pencil, Plus, Search, Tag, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Modal } from "@/components/modal";
import { useToast } from "@/contexts/toast-context";
import {
  centavosDeNumero,
  centavosParaCampo,
  precoPorMarkup,
  reaisParaCentavos,
  valorDoCampo,
} from "@/lib/dinheiro";
import { formatarCentavos, formatBRL, formatQty, labelUnidadeMedida } from "@/lib/format";
import { lerQuantidade, quantidadeParaCampo } from "@/lib/numero";
import { margemFromPrecos, markupFromPrecos } from "@/lib/produto-precos";
import type { UnidadeMedida } from "@/lib/validators";

type Categoria = { id: string; nome: string };

type Produto = {
  id: string;
  codigo: string;
  nome: string;
  precoCusto: number;
  precoVenda: number;
  markupPercent: number;
  unidadeMedida: string;
  estoqueAtual: number;
  estoqueMinimo: number;
  categoriaId: string | null;
  categoria: Categoria | null;
  ativo: boolean;
  lucroEstimado?: number;
  margemPercent?: number | null;
};

type ListResponse = {
  data: Produto[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

function useDebounced<T>(value: T, delay: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), delay);
    return () => window.clearTimeout(t);
  }, [value, delay]);
  return v;
}

/** Centavos do campo de preço; texto incompleto ou inválido conta como zero na prévia. */
const centavosDoCampo = (texto: string) => reaisParaCentavos(texto) || 0;

function quantidadeDoCampo(texto: string): number {
  if (!texto.trim()) return 0;
  const { valor, erro } = lerQuantidade(texto);
  if (erro !== null) throw new Error(erro);
  return valor;
}

function formatPct(n: number): string {
  return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(n);
}

const estoqueDoCadastro = (p: Produto) => quantidadeParaCampo(p.estoqueAtual ?? 0);

/** O saldo mudou depois que a tela foi aberta; traz o saldo atual para ela se corrigir. */
class EstoqueAlterado extends Error {
  constructor(
    message: string,
    readonly estoqueAtual: number,
  ) {
    super(message);
  }
}
async function lerResposta(r: Response, padrao: string) {
  const j = await r.json().catch(() => ({}));
  if (r.ok) return j;
  if (j.codigo === "ESTOQUE_ALTERADO") throw new EstoqueAlterado(j.error, j.estoqueAtual);
  throw new Error(j.error ?? padrao);
}

export default function ProdutosPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [q, setQ] = useState("");
  const dq = useDebounced(q, 300);
  const [ativo, setAtivo] = useState<"todos" | "ativo" | "inativo">("todos");
  const [filtroCategoria, setFiltroCategoria] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const categoriasQ = useQuery({
    queryKey: ["categorias"],
    queryFn: async () => {
      const r = await fetch("/api/categorias");
      if (!r.ok) throw new Error("Falha ao listar categorias");
      const j = await r.json();
      return j.data as Categoria[];
    },
  });

  const query = useQuery({
    queryKey: ["produtos", { q: dq, ativo, page, filtroCategoria, pageSize }],
    queryFn: async () => {
      const sp = new URLSearchParams();
      if (dq) sp.set("q", dq);
      if (ativo !== "todos") sp.set("ativo", ativo);
      if (filtroCategoria) sp.set("categoriaId", filtroCategoria);
      sp.set("page", String(page));
      sp.set("pageSize", String(pageSize));
      const r = await fetch(`/api/produtos?${sp.toString()}`);
      if (!r.ok) throw new Error("Falha ao listar produtos");
      return r.json() as Promise<ListResponse>;
    },
  });

  useEffect(() => {
    setPage(1);
  }, [dq, ativo, filtroCategoria, pageSize]);

  const [formOpen, setFormOpen] = useState(false);
  const [tab, setTab] = useState<"geral" | "precos" | "estoque">("geral");
  const [editing, setEditing] = useState<Produto | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Produto | null>(null);

  const [nome, setNome] = useState("");
  const [codigo, setCodigo] = useState("");
  const [unidadeMedida, setUnidadeMedida] = useState<UnidadeMedida>("UN");
  const [categoriaId, setCategoriaId] = useState("");
  const [precoCusto, setPrecoCusto] = useState("0");
  const [precoVenda, setPrecoVenda] = useState("0");
  const [markupStr, setMarkupStr] = useState("0");
  const [ativoForm, setAtivoForm] = useState(true);
  const [estoqueAtual, setEstoqueAtual] = useState("0");
  const [estoqueMinimo, setEstoqueMinimo] = useState("0");

  const [novaCatOpen, setNovaCatOpen] = useState(false);
  const [novaCatNome, setNovaCatNome] = useState("");

  // Ajuste de estoque modal
  const [ajusteOpen, setAjusteOpen] = useState(false);
  const [ajusteProduto, setAjusteProduto] = useState<Produto | null>(null);
  const [ajusteTipo, setAjusteTipo] = useState<"ENTRADA" | "SAIDA" | "AJUSTE">("ENTRADA");
  const [ajusteQtd, setAjusteQtd] = useState("");
  const [ajusteMotivo, setAjusteMotivo] = useState("");

  const createCategoria = useMutation({
    mutationFn: async () => {
      const r = await fetch("/api/categorias", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nome: novaCatNome }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? "Erro ao criar categoria");
      return j as Categoria;
    },
    onSuccess: async (c) => {
      toast.push("success", "Categoria criada.");
      setCategoriaId(c.id);
      setNovaCatOpen(false);
      setNovaCatNome("");
      await qc.invalidateQueries({ queryKey: ["categorias"] });
    },
    onError: (e: Error) => toast.push("error", e.message),
  });

  const ajusteMutation = useMutation({
    mutationFn: async () => {
      const r = await fetch("/api/estoque", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          produtoId: ajusteProduto!.id,
          tipo: ajusteTipo,
          quantidade: quantidadeDoCampo(ajusteQtd),
          motivo: ajusteMotivo,
          estoqueAnterior: ajusteProduto!.estoqueAtual,
        }),
      });
      return lerResposta(r, "Erro no ajuste");
    },
    onSuccess: async () => {
      toast.push("success", "Estoque ajustado.");
      setAjusteOpen(false);
      await qc.invalidateQueries({ queryKey: ["produtos"] });
    },
    onError: (e: Error) => {
      toast.push("error", e.message);
      if (!(e instanceof EstoqueAlterado)) return;
      setAjusteProduto((p) => p && { ...p, estoqueAtual: e.estoqueAtual });
      setAjusteQtd("");
      void qc.invalidateQueries({ queryKey: ["produtos"] });
    },
  });

  function atualizarMarkupAPartirDaVenda(vendaStr: string) {
    const custo = centavosDoCampo(precoCusto);
    if (custo > 0)
      setMarkupStr(String(markupFromPrecos(custo, centavosDoCampo(vendaStr))).replace(".", ","));
  }

  function atualizarVendaPeloMarkup(custoStr: string, markup: string) {
    const custo = centavosDoCampo(custoStr);
    const { valor: percentual } = lerQuantidade(markup);
    if (custo > 0 && percentual !== null)
      setPrecoVenda(centavosParaCampo(Math.max(0, precoPorMarkup(custo, percentual))));
  }

  const openCreate = () => {
    setEditing(null);
    setTab("geral");
    setNome("");
    setCodigo("");
    setUnidadeMedida("UN");
    setCategoriaId("");
    setPrecoCusto("0");
    setPrecoVenda("0");
    setMarkupStr("0");
    setAtivoForm(true);
    setEstoqueAtual("0");
    setEstoqueMinimo("0");
    setFormOpen(true);
  };

  const openEdit = (p: Produto) => {
    setEditing(p);
    setTab("geral");
    setNome(p.nome);
    setCodigo(p.codigo);
    setUnidadeMedida((p.unidadeMedida as UnidadeMedida) || "UN");
    setCategoriaId(p.categoriaId ?? "");
    setPrecoCusto(centavosParaCampo(centavosDeNumero(p.precoCusto)));
    setPrecoVenda(centavosParaCampo(centavosDeNumero(p.precoVenda)));
    setMarkupStr(String(p.markupPercent ?? 0).replace(".", ","));
    setAtivoForm(p.ativo);
    setEstoqueAtual(estoqueDoCadastro(p));
    setEstoqueMinimo(quantidadeParaCampo(p.estoqueMinimo ?? 0));
    setFormOpen(true);
  };

  const openAjuste = (p: Produto) => {
    setAjusteProduto(p);
    setAjusteTipo("ENTRADA");
    setAjusteQtd("");
    setAjusteMotivo("");
    setAjusteOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        nome,
        codigo,
        precoCusto: valorDoCampo(precoCusto),
        precoVenda: valorDoCampo(precoVenda),
        unidadeMedida,
        // Sem mudança no campo, o saldo não é enviado: uma venda feita com o
        // cadastro aberto não pode ser desfeita ao salvar.
        ...(editing && estoqueAtual === estoqueDoCadastro(editing)
          ? {}
          : {
              estoqueAtual: quantidadeDoCampo(estoqueAtual),
              ...(editing ? { estoqueAnterior: editing.estoqueAtual } : {}),
            }),
        estoqueMinimo: quantidadeDoCampo(estoqueMinimo),
        categoriaId: categoriaId ? categoriaId : null,
        ativo: ativoForm,
      };
      if (editing) {
        const r = await fetch(`/api/produtos/${editing.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        return lerResposta(r, "Erro ao atualizar");
      }
      const r = await fetch("/api/produtos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? "Erro ao cadastrar");
      return j;
    },
    onSuccess: async () => {
      toast.push("success", editing ? "Produto atualizado." : "Produto cadastrado.");
      setFormOpen(false);
      await qc.invalidateQueries({ queryKey: ["produtos"] });
      await qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (e: Error) => {
      toast.push("error", e.message);
      if (!(e instanceof EstoqueAlterado) || !editing) return;
      // O campo volta para o saldo atual: salvar de novo sem conferir não o altera.
      const atual = { ...editing, estoqueAtual: e.estoqueAtual };
      setEditing(atual);
      setEstoqueAtual(estoqueDoCadastro(atual));
      setTab("estoque");
      void qc.invalidateQueries({ queryKey: ["produtos"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const r = await fetch(`/api/produtos/${id}`, { method: "DELETE" });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? "Erro ao excluir");
    },
    onSuccess: async () => {
      toast.push("success", "Produto excluído.");
      setDeleteTarget(null);
      await qc.invalidateQueries({ queryKey: ["produtos"] });
      await qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (e: Error) => toast.push("error", e.message),
  });

  const rows = query.data?.data ?? [];
  const totalPages = query.data?.totalPages ?? 1;
  const categorias = categoriasQ.data ?? [];

  const filters = useMemo(
    () => (
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="w-full lg:max-w-md">
          <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Pesquisar</label>
          <div className="relative mt-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Nome, código ou categoria..."
              className="w-full rounded-xl border border-zinc-200 bg-white py-2.5 pl-10 pr-3 text-sm outline-none ring-emerald-600/30 focus:ring-4 dark:border-zinc-800 dark:bg-zinc-950"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Categoria</label>
            <select value={filtroCategoria} onChange={(e) => setFiltroCategoria(e.target.value)} className="mt-1 min-w-[10rem] rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-950">
              <option value="">Todas</option>
              {categorias.map((c) => (<option key={c.id} value={c.id}>{c.nome}</option>))}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Situação</label>
            <select value={ativo} onChange={(e) => setAtivo(e.target.value as typeof ativo)} className="mt-1 w-44 rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-950">
              <option value="todos">Todos</option>
              <option value="ativo">Ativos</option>
              <option value="inativo">Inativos</option>
            </select>
          </div>
          <button type="button" onClick={openCreate} className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700">
            <Plus className="h-4 w-4" />
            Novo produto
          </button>
        </div>
      </div>
    ),
    [q, ativo, filtroCategoria, categorias]
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Produtos</h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Cadastro, estoque, markup e margem bruta. Margem estimada sem taxas, impostos ou despesas. Custo e venda devem ser maiores que zero.
          </p>
        </div>
      </div>

      {filters}

      <div className="overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <div className="overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="border-b border-zinc-200 bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/40 dark:text-zinc-400">
              <tr>
                <th className="px-3 py-3">Código</th>
                <th className="px-3 py-3">Nome</th>
                <th className="px-3 py-3">Categoria</th>
                <th className="px-3 py-3">Venda</th>
                <th className="px-3 py-3">Margem bruta</th>
                <th className="px-3 py-3">Estoque</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {query.isError ? (
                <tr><td className="px-4 py-6 text-red-700 dark:text-red-300" colSpan={8}>Não foi possível carregar a lista.</td></tr>
              ) : rows.length === 0 ? (
                <tr><td className="px-4 py-10 text-zinc-600 dark:text-zinc-400" colSpan={8}>Nenhum produto encontrado.</td></tr>
              ) : (
                rows.map((p) => {
                  const estoqueBaixo = p.estoqueMinimo > 0 && p.estoqueAtual <= p.estoqueMinimo;
                  return (
                    <tr key={p.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/40">
                      <td className="px-3 py-3 font-mono text-xs">{p.codigo}</td>
                      <td className="px-3 py-3 font-medium">{p.nome}</td>
                      <td className="px-3 py-3 text-xs text-zinc-600 dark:text-zinc-400">{p.categoria?.nome ?? "—"}</td>
                      <td className="px-3 py-3 whitespace-nowrap">{formatBRL(p.precoVenda)}</td>
                      <td className="px-3 py-3 whitespace-nowrap">{p.margemPercent == null ? "—" : `${formatPct(p.margemPercent)}%`}</td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-1">
                          <span className={`tabular-nums ${estoqueBaixo ? "font-semibold text-amber-700 dark:text-amber-300" : ""}`}>
                            {formatQty(p.estoqueAtual)}
                          </span>
                          {estoqueBaixo && (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                              <AlertTriangle className="h-2.5 w-2.5" />
                              Baixo
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-zinc-500">mín: {formatQty(p.estoqueMinimo)}</div>
                      </td>
                      <td className="px-3 py-3">
                        <span className={p.ativo ? "rounded-full bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200" : "rounded-full bg-zinc-100 px-2 py-1 text-xs font-semibold text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"}>
                          {p.ativo ? "Ativo" : "Inativo"}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex justify-end gap-1">
                          <button type="button" onClick={() => openAjuste(p)} className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900" aria-label="Ajustar estoque" title="Ajustar estoque">
                            <Package className="h-3.5 w-3.5" />
                          </button>
                          <button type="button" onClick={() => openEdit(p)} className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900" aria-label="Editar">
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button type="button" onClick={() => setDeleteTarget(p)} className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-red-200 text-red-700 hover:bg-red-50 dark:border-red-900/50 dark:text-red-300 dark:hover:bg-red-950/30" aria-label="Excluir">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-col gap-3 border-t border-zinc-200 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800">
          <div className="flex flex-col gap-2 text-zinc-600 sm:flex-row sm:items-center dark:text-zinc-400">
            <span>
              Página <span className="font-semibold text-zinc-900 dark:text-zinc-100">{page}</span> de{" "}
              <span className="font-semibold text-zinc-900 dark:text-zinc-100">{totalPages}</span>
            </span>
            <label className="inline-flex items-center gap-2 text-xs">
              Exibir
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-xs font-semibold text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
              produtos
            </label>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="rounded-xl border border-zinc-200 px-3 py-2 text-sm font-semibold hover:bg-zinc-50 disabled:opacity-40 dark:border-zinc-800 dark:hover:bg-zinc-900">Anterior</button>
            <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="rounded-xl border border-zinc-200 px-3 py-2 text-sm font-semibold hover:bg-zinc-50 disabled:opacity-40 dark:border-zinc-800 dark:hover:bg-zinc-900">Próxima</button>
          </div>
        </div>
      </div>

      {/* Create/Edit Product Modal */}
      <Modal open={formOpen} title={editing ? "Editar produto" : "Novo produto"} onClose={() => setFormOpen(false)} footer={<><button type="button" onClick={() => setFormOpen(false)} className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-sm font-semibold hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900 sm:w-auto">Cancelar</button><button type="button" onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending} className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 sm:w-auto">{saveMutation.isPending ? "Salvando..." : "Salvar"}</button></>}>
        <div className="flex gap-2 border-b border-zinc-200 pb-3 dark:border-zinc-800">
          <button type="button" onClick={() => setTab("geral")} className={tab === "geral" ? "rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white" : "rounded-lg px-3 py-1.5 text-xs font-semibold text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"}>Dados gerais</button>
          <button type="button" onClick={() => setTab("precos")} className={tab === "precos" ? "rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white" : "rounded-lg px-3 py-1.5 text-xs font-semibold text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"}>Preços</button>
          <button type="button" onClick={() => setTab("estoque")} className={tab === "estoque" ? "rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white" : "rounded-lg px-3 py-1.5 text-xs font-semibold text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"}>Estoque</button>
        </div>

        <div className="mt-4 grid gap-3">
          {tab === "geral" ? (
            <>
              <div><label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Nome</label><input value={nome} onChange={(e) => setNome(e.target.value)} className="mt-1 w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-950" /></div>
              <div><label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Código</label><input value={codigo} onChange={(e) => setCodigo(e.target.value)} disabled={!!editing} className="mt-1 w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm disabled:opacity-60 dark:border-zinc-800 dark:bg-zinc-950" />{editing ? <p className="mt-1 text-xs text-zinc-500">O código não pode ser alterado.</p> : null}</div>
              <div><label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Unidade de medida</label><select value={unidadeMedida} onChange={(e) => setUnidadeMedida(e.target.value as UnidadeMedida)} className="mt-1 w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-950"><option value="KG">Kg</option><option value="UN">Un (unidade)</option><option value="CX">Cx (caixa)</option><option value="G">g (grama)</option></select></div>
              <div>
                <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Categoria</label>
                <div className="mt-1 flex gap-2">
                  <select value={categoriaId} onChange={(e) => setCategoriaId(e.target.value)} className="min-w-0 flex-1 rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-950">
                    <option value="">Sem categoria</option>
                    {categorias.map((c) => (<option key={c.id} value={c.id}>{c.nome}</option>))}
                  </select>
                  <button type="button" onClick={() => setNovaCatOpen(true)} className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-zinc-200 px-3 py-2 text-xs font-semibold hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"><Tag className="h-3.5 w-3.5" />Nova</button>
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ativoForm} onChange={(e) => setAtivoForm(e.target.checked)} />Produto ativo</label>
            </>
          ) : tab === "precos" ? (
            <>
              <div><label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Preço de custo (R$)</label><input value={precoCusto} onChange={(e) => { setPrecoCusto(e.target.value); atualizarVendaPeloMarkup(e.target.value, markupStr); }} inputMode="decimal" className="mt-1 w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-950" /></div>
              <div><label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Markup sobre o custo (%)</label><input value={markupStr} onChange={(e) => { setMarkupStr(e.target.value); atualizarVendaPeloMarkup(precoCusto, e.target.value); }} inputMode="decimal" className="mt-1 w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-950" /><p className="mt-1 text-xs text-zinc-500">Altere o markup para recalcular o preço de venda, ou ajuste o preço abaixo.</p></div>
              <div><label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Preço de venda (R$)</label><input value={precoVenda} onChange={(e) => { setPrecoVenda(e.target.value); atualizarMarkupAPartirDaVenda(e.target.value); }} inputMode="decimal" className="mt-1 w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-950" /></div>
              <div className="rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900/40 dark:text-zinc-300">Lucro bruto unitário estimado: <span className="font-semibold">{formatarCentavos(centavosDoCampo(precoVenda) - centavosDoCampo(precoCusto))}</span></div>
              <div className="rounded-xl border border-zinc-200 px-3 py-2 text-xs dark:border-zinc-800">Margem bruta: <strong>{margemFromPrecos(centavosDoCampo(precoCusto), centavosDoCampo(precoVenda)) == null ? "Informe custo e venda maiores que zero" : `${formatPct(margemFromPrecos(centavosDoCampo(precoCusto), centavosDoCampo(precoVenda))!)}%`}</strong><p className="mt-1 text-zinc-500">Sobre o preço de venda, sem taxas, impostos ou despesas. Valores negativos indicam prejuízo bruto.</p></div>
            </>
          ) : (
            <>
              <div><label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Estoque atual</label><input value={estoqueAtual} onChange={(e) => setEstoqueAtual(e.target.value)} inputMode="decimal" className="mt-1 w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-950" /></div>
              <div><label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Estoque mínimo</label><input value={estoqueMinimo} onChange={(e) => setEstoqueMinimo(e.target.value)} inputMode="decimal" className="mt-1 w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-950" /><p className="mt-1 text-xs text-zinc-500">O sistema avisará quando o estoque ficar abaixo deste valor.</p></div>
            </>
          )}
        </div>
      </Modal>

      {/* Ajuste de estoque modal */}
      <Modal open={ajusteOpen} title={`Ajustar estoque: ${ajusteProduto?.nome ?? ""}`} onClose={() => setAjusteOpen(false)} footer={<><button type="button" onClick={() => setAjusteOpen(false)} className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-sm font-semibold hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900 sm:w-auto">Cancelar</button><button type="button" disabled={ajusteMutation.isPending || !ajusteMotivo.trim() || !ajusteQtd.trim()} onClick={() => ajusteMutation.mutate()} className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 sm:w-auto">{ajusteMutation.isPending ? "Salvando..." : "Confirmar ajuste"}</button></>}>
        <div className="space-y-3">
          {ajusteProduto && (
            <div className="rounded-lg border border-zinc-200 px-3 py-2 text-xs dark:border-zinc-800">
              Estoque atual: <span className="font-semibold">{formatQty(ajusteProduto.estoqueAtual)}</span>
            </div>
          )}
          <div>
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Tipo</label>
            <select value={ajusteTipo} onChange={(e) => setAjusteTipo(e.target.value as typeof ajusteTipo)} className="mt-1 w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-950">
              <option value="ENTRADA">Entrada (adicionar)</option>
              <option value="SAIDA">Saída (remover)</option>
              <option value="AJUSTE">Ajuste (definir valor absoluto)</option>
            </select>
          </div>
          <div><label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Quantidade</label><input value={ajusteQtd} onChange={(e) => setAjusteQtd(e.target.value)} inputMode="decimal" className="mt-1 w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-950" /></div>
          <div><label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Motivo (obrigatório)</label><input value={ajusteMotivo} onChange={(e) => setAjusteMotivo(e.target.value)} className="mt-1 w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-950" placeholder="Ex.: Contagem física, reposição..." /></div>
        </div>
      </Modal>

      {/* Nova categoria modal */}
      <Modal open={novaCatOpen} title="Nova categoria" onClose={() => setNovaCatOpen(false)} footer={<><button type="button" onClick={() => setNovaCatOpen(false)} className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-sm font-semibold hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900 sm:w-auto">Cancelar</button><button type="button" disabled={!novaCatNome.trim() || createCategoria.isPending} onClick={() => createCategoria.mutate()} className="w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 sm:w-auto">{createCategoria.isPending ? "Salvando..." : "Criar"}</button></>}>
        <div><label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">Nome da categoria</label><input value={novaCatNome} onChange={(e) => setNovaCatNome(e.target.value)} className="mt-1 w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-950" placeholder="Ex.: Mercearia" /></div>
      </Modal>

      {/* Delete modal */}
      <Modal open={!!deleteTarget} title="Excluir produto?" onClose={() => setDeleteTarget(null)} footer={<><button type="button" onClick={() => setDeleteTarget(null)} className="w-full rounded-xl border border-zinc-200 px-4 py-2.5 text-sm font-semibold hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900 sm:w-auto">Cancelar</button><button type="button" onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)} disabled={deleteMutation.isPending} className="w-full rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60 sm:w-auto">{deleteMutation.isPending ? "Excluindo..." : "Excluir"}</button></>}>
        <p className="text-sm text-zinc-700 dark:text-zinc-300">Tem certeza que deseja excluir <span className="font-semibold">{deleteTarget?.nome}</span>? Esta ação não pode ser desfeita.</p>
      </Modal>
    </div>
  );
}
