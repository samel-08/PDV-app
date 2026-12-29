"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, KeyRound, LogOut, Pencil, RefreshCw, ShieldOff, ShieldCheck, UserPlus } from "lucide-react";
import { useState } from "react";
import { Modal } from "@/components/modal";
import { useSession } from "@/components/session-gate";
import { useToast } from "@/contexts/toast-context";
import { formatDateTime } from "@/lib/format";

type Cargo = "ADMINISTRADOR" | "GERENTE" | "CAIXA";
type Funcionario = {
  id: string;
  nome: string;
  login: string;
  cargo: Cargo;
  situacao: "ATIVO" | "BLOQUEADO" | "BLOQUEADO_PLATAFORMA";
  linkPendente: { finalidade: "CONVITE" | "REDEFINICAO"; expiraEm: string; expirado: boolean } | null;
  sessoesAtivas: number;
  gerenciadoPelaPlataforma: boolean;
  voce: boolean;
  criadoEm: string;
};
type LinkEntregue = {
  /** null quando o link foi só para o e-mail da pessoa. */
  caminho: string | null;
  finalidade: "CONVITE" | "REDEFINICAO";
  expiraEm: string;
  emailEnviado: boolean;
};
type Acao = "bloquear" | "reativar" | "encerrar-sessoes" | "link-senha";

const CARGOS: { valor: Cargo; rotulo: string; descricao: string }[] = [
  { valor: "ADMINISTRADOR", rotulo: "Administrador", descricao: "Acesso total, inclusive funcionários, configurações e assinatura." },
  { valor: "GERENTE", rotulo: "Gerente", descricao: "Produtos, estoque, caixa e relatórios. Sem funcionários, configurações e assinatura." },
  { valor: "CAIXA", rotulo: "Caixa", descricao: "Somente o PDV e o histórico de vendas." },
];
const ROTULO_CARGO = Object.fromEntries(CARGOS.map((c) => [c.valor, c.rotulo])) as Record<Cargo, string>;

const SITUACAO: Record<Funcionario["situacao"], { rotulo: string; classe: string }> = {
  ATIVO: { rotulo: "Ativo", classe: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200" },
  BLOQUEADO: { rotulo: "Bloqueado", classe: "bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200" },
  BLOQUEADO_PLATAFORMA: { rotulo: "Bloqueado pela plataforma", classe: "bg-red-100 text-red-900 dark:bg-red-950/60 dark:text-red-200" },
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

const botao =
  "inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50";
const botaoSecundario = `${botao} border border-zinc-200 bg-white hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950 dark:hover:bg-zinc-900`;
const botaoPrimario = `${botao} bg-emerald-600 font-semibold text-white hover:bg-emerald-700`;
const botaoLinha =
  "inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs font-medium hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-800 dark:hover:bg-zinc-900";
const campo =
  "mt-1 w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm disabled:opacity-60 dark:border-zinc-800 dark:bg-zinc-950";
const rotulo = "text-xs font-medium text-zinc-600 dark:text-zinc-400";

function SeletorCargo({
  valor,
  mudar,
  desabilitado,
}: {
  valor: Cargo;
  mudar: (cargo: Cargo) => void;
  desabilitado?: boolean;
}) {
  return (
    <fieldset disabled={desabilitado} className="space-y-2">
      <legend className={rotulo}>Cargo</legend>
      {CARGOS.map((c) => (
        <label
          key={c.valor}
          className="flex cursor-pointer gap-3 rounded-xl border border-zinc-200 p-3 text-sm has-[:checked]:border-emerald-600 has-[:checked]:bg-emerald-50 dark:border-zinc-800 dark:has-[:checked]:bg-emerald-950/30"
        >
          <input
            type="radio"
            name="cargo"
            value={c.valor}
            checked={valor === c.valor}
            onChange={() => mudar(c.valor)}
            className="mt-0.5"
          />
          <span>
            <span className="font-medium">{c.rotulo}</span>
            <span className="block text-xs text-zinc-500">{c.descricao}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export default function FuncionariosPage() {
  const session = useSession();
  const toast = useToast();
  const client = useQueryClient();
  const [novo, setNovo] = useState<{ nome: string; login: string; cargo: Cargo } | null>(null);
  const [edicao, setEdicao] = useState<{ alvo: Funcionario; nome: string; cargo: Cargo } | null>(null);
  const [confirmacao, setConfirmacao] = useState<{ alvo: Funcionario; acao: Acao } | null>(null);
  const [linkGerado, setLinkGerado] = useState<{ nome: string; login: string; link: LinkEntregue } | null>(null);

  const lista = useQuery({
    queryKey: ["funcionarios"],
    queryFn: () => api<{ funcionarios: Funcionario[]; codigoLogin: string }>("/api/funcionarios"),
    enabled: session?.cargo === "ADMINISTRADOR",
  });
  const atualizar = () => void client.invalidateQueries({ queryKey: ["funcionarios"] });

  const criar = useMutation({
    mutationFn: (dados: { nome: string; login: string; cargo: Cargo }) =>
      api<{ funcionario: Funcionario; link: LinkEntregue }>("/api/funcionarios", {
        method: "POST",
        body: JSON.stringify(dados),
      }),
    onSuccess: (r) => {
      setNovo(null);
      setLinkGerado({ nome: r.funcionario.nome, login: r.funcionario.login, link: r.link });
      atualizar();
    },
  });
  const editar = useMutation({
    mutationFn: (dados: { id: string; nome?: string; cargo?: Cargo }) =>
      api<{ alterado: boolean; sessoesEncerradas: number }>(`/api/funcionarios/${encodeURIComponent(dados.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ nome: dados.nome, cargo: dados.cargo }),
      }),
    onSuccess: (r) => {
      setEdicao(null);
      toast.push(
        "success",
        !r.alterado
          ? "Nada foi alterado."
          : r.sessoesEncerradas
            ? "Alterações salvas. As sessões abertas do funcionário foram encerradas."
            : "Alterações salvas.",
      );
      atualizar();
    },
  });
  const executar = useMutation({
    mutationFn: ({ alvo, acao }: { alvo: Funcionario; acao: Acao }) =>
      api<{ link?: LinkEntregue; sessoesEncerradas?: number; alterado?: boolean }>(
        `/api/funcionarios/${encodeURIComponent(alvo.id)}/${acao}`,
        { method: "POST" },
      ),
    onSuccess: (r, { alvo, acao }) => {
      setConfirmacao(null);
      if (acao === "link-senha" && r.link?.caminho) setLinkGerado({ nome: alvo.nome, login: alvo.login, link: r.link });
      else if (acao === "link-senha") toast.push("success", `Enviamos o link de senha para ${alvo.login}.`);
      else
        toast.push(
          "success",
          acao === "bloquear"
            ? `${alvo.nome} foi bloqueado(a).`
            : acao === "reativar"
              ? `${alvo.nome} foi reativado(a).`
              : `${r.sessoesEncerradas ?? 0} sessão(ões) encerrada(s).`,
        );
      atualizar();
    },
    onError: (e: Error) => {
      setConfirmacao(null);
      toast.push("error", e.message);
    },
  });

  if (session && session.cargo !== "ADMINISTRADOR")
    return (
      <p className="rounded-2xl border border-zinc-200 bg-white p-6 text-sm text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400">
        Somente o administrador da empresa gerencia funcionários.
      </p>
    );

  const funcionarios = lista.data?.funcionarios ?? [];
  const ativos = funcionarios.filter((f) => f.situacao === "ATIVO").length;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Funcionários</h1>
          <p className="text-sm text-zinc-500">
            Quem acessa o PDV desta empresa e com qual cargo.
            {lista.data ? ` ${ativos} ativo(s) de ${funcionarios.length}.` : ""}
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => void lista.refetch()} className={botaoSecundario}>
            <RefreshCw className={`h-4 w-4 ${lista.isFetching ? "animate-spin" : ""}`} aria-hidden />
            Atualizar
          </button>
          <button
            type="button"
            onClick={() => {
              criar.reset();
              setNovo({ nome: "", login: "", cargo: "CAIXA" });
            }}
            className={botaoPrimario}
          >
            <UserPlus className="h-4 w-4" aria-hidden />
            Novo funcionário
          </button>
        </div>
      </header>

      {lista.isError ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-red-50 p-4 text-sm text-red-900 dark:bg-red-950/40 dark:text-red-100">
          <span>{(lista.error as Error).message}</span>
          <button type="button" onClick={() => void lista.refetch()} className={botaoLinha}>
            Tentar de novo
          </button>
        </div>
      ) : null}

      <section
        aria-busy={lista.isLoading}
        aria-label="Lista de funcionários"
        className="overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950"
      >
        {lista.isLoading ? (
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-900">
            {[0, 1, 2].map((i) => (
              <li key={i} className="flex animate-pulse items-center gap-4 p-4">
                <div className="h-10 w-10 rounded-full bg-zinc-200 dark:bg-zinc-800" />
                <div className="flex-1 space-y-2">
                  <div className="h-3 w-1/3 rounded bg-zinc-200 dark:bg-zinc-800" />
                  <div className="h-3 w-1/4 rounded bg-zinc-100 dark:bg-zinc-900" />
                </div>
              </li>
            ))}
          </ul>
        ) : funcionarios.length === 0 && !lista.isError ? (
          <p className="p-6 text-sm text-zinc-500">Nenhum funcionário cadastrado.</p>
        ) : (
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-900">
            {funcionarios.map((f) => {
              const ocupado = executar.isPending && executar.variables?.alvo.id === f.id;
              return (
                <li key={f.id} className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{f.nome}</span>
                      {f.voce ? (
                        <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs text-sky-900 dark:bg-sky-950/60 dark:text-sky-200">você</span>
                      ) : null}
                      <span className={`rounded-full px-2 py-0.5 text-xs ${SITUACAO[f.situacao].classe}`}>{SITUACAO[f.situacao].rotulo}</span>
                      <span className="rounded-full border border-zinc-200 px-2 py-0.5 text-xs dark:border-zinc-800">{ROTULO_CARGO[f.cargo] ?? f.cargo}</span>
                    </div>
                    <p className="truncate text-sm text-zinc-500">{f.login}</p>
                    <p className="text-xs text-zinc-500">
                      {f.sessoesAtivas ? `${f.sessoesAtivas} sessão(ões) aberta(s)` : "Nenhuma sessão aberta"}
                      {f.linkPendente
                        ? f.linkPendente.expirado
                          ? ` · ${f.linkPendente.finalidade === "CONVITE" ? "Convite" : "Link de senha"} expirado`
                          : ` · ${f.linkPendente.finalidade === "CONVITE" ? "Convite pendente" : "Link de senha pendente"} até ${formatDateTime(f.linkPendente.expiraEm)}`
                        : ""}
                      {f.gerenciadoPelaPlataforma ? " · gerenciado pela plataforma" : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={botaoLinha}
                      onClick={() => {
                        editar.reset();
                        setEdicao({ alvo: f, nome: f.nome, cargo: f.cargo });
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden /> Editar
                    </button>
                    {!f.voce && f.situacao === "ATIVO" ? (
                      <button type="button" className={botaoLinha} disabled={ocupado} onClick={() => setConfirmacao({ alvo: f, acao: "bloquear" })}>
                        <ShieldOff className="h-3.5 w-3.5" aria-hidden /> Bloquear
                      </button>
                    ) : null}
                    {f.situacao === "BLOQUEADO" ? (
                      <button type="button" className={botaoLinha} disabled={ocupado} onClick={() => executar.mutate({ alvo: f, acao: "reativar" })}>
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden /> Reativar
                      </button>
                    ) : null}
                    {f.sessoesAtivas > 0 && !(f.voce && f.sessoesAtivas === 1) ? (
                      <button type="button" className={botaoLinha} disabled={ocupado} onClick={() => setConfirmacao({ alvo: f, acao: "encerrar-sessoes" })}>
                        <LogOut className="h-3.5 w-3.5" aria-hidden /> {f.voce ? "Sair dos outros aparelhos" : "Encerrar sessões"}
                      </button>
                    ) : null}
                    {!f.voce && f.situacao === "ATIVO" ? (
                      <button type="button" className={botaoLinha} disabled={ocupado} onClick={() => setConfirmacao({ alvo: f, acao: "link-senha" })}>
                        <KeyRound className="h-3.5 w-3.5" aria-hidden /> Link de senha
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <Modal open={novo !== null} title="Novo funcionário" onClose={() => setNovo(null)}>
        {novo ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              criar.mutate(novo);
            }}
          >
            <div>
              <label htmlFor="novo-nome" className={rotulo}>Nome</label>
              <input id="novo-nome" required maxLength={120} value={novo.nome} onChange={(e) => setNovo({ ...novo, nome: e.target.value })} className={campo} />
            </div>
            <div>
              <label htmlFor="novo-login" className={rotulo}>Usuário</label>
              <input
                id="novo-login"
                required
                minLength={3}
                maxLength={60}
                autoComplete="off"
                autoCapitalize="none"
                value={novo.login}
                onChange={(e) => setNovo({ ...novo, login: e.target.value })}
                className={campo}
                aria-describedby="novo-login-ajuda"
              />
              <p id="novo-login-ajuda" className="mt-1 text-xs text-zinc-500">
                O funcionário entra com{" "}
                <strong className="font-medium">
                  {novo.login.trim().toLowerCase() || "usuario"}.{lista.data?.codigoLogin ?? "código da loja"}
                </strong>
                . Use letras sem acento, números, ponto ou hífen. Se ele esquecer a senha, gere um link por esta tela.
              </p>
            </div>
            <SeletorCargo valor={novo.cargo} mudar={(cargo) => setNovo({ ...novo, cargo })} />
            <p className="text-xs text-zinc-500">
              Ao salvar, você recebe um link de convite de uso único (válido por 72 horas) para o funcionário criar a própria senha.
            </p>
            {criar.isError ? (
              <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-100">
                {(criar.error as Error).message}
              </p>
            ) : null}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setNovo(null)} className={botaoSecundario}>Cancelar</button>
              <button type="submit" disabled={criar.isPending} className={botaoPrimario}>
                {criar.isPending ? "Salvando..." : "Cadastrar e gerar convite"}
              </button>
            </div>
          </form>
        ) : null}
      </Modal>

      <Modal open={edicao !== null} title="Editar funcionário" onClose={() => setEdicao(null)}>
        {edicao ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              editar.mutate({
                id: edicao.alvo.id,
                nome: edicao.nome !== edicao.alvo.nome ? edicao.nome : undefined,
                cargo: edicao.cargo !== edicao.alvo.cargo ? edicao.cargo : undefined,
              });
            }}
          >
            <p className="text-sm text-zinc-500">Login: {edicao.alvo.login}</p>
            <div>
              <label htmlFor="editar-nome" className={rotulo}>Nome</label>
              <input
                id="editar-nome"
                required
                maxLength={120}
                disabled={edicao.alvo.gerenciadoPelaPlataforma}
                value={edicao.nome}
                onChange={(e) => setEdicao({ ...edicao, nome: e.target.value })}
                className={campo}
              />
              {edicao.alvo.gerenciadoPelaPlataforma ? (
                <p className="mt-1 text-xs text-zinc-500">Esta conta é gerenciada pela plataforma; o nome só muda pelo suporte.</p>
              ) : null}
            </div>
            <SeletorCargo valor={edicao.cargo} mudar={(cargo) => setEdicao({ ...edicao, cargo })} desabilitado={edicao.alvo.voce} />
            {edicao.alvo.voce ? (
              <p className="text-xs text-zinc-500">Você não pode alterar o próprio cargo. Peça a outro administrador.</p>
            ) : edicao.cargo !== edicao.alvo.cargo ? (
              <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
                Ao mudar o cargo, as sessões abertas deste funcionário são encerradas e ele precisa entrar de novo.
              </p>
            ) : null}
            {editar.isError ? (
              <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-100">
                {(editar.error as Error).message}
              </p>
            ) : null}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setEdicao(null)} className={botaoSecundario}>Cancelar</button>
              <button
                type="submit"
                disabled={editar.isPending || (edicao.nome === edicao.alvo.nome && edicao.cargo === edicao.alvo.cargo)}
                className={botaoPrimario}
              >
                {editar.isPending ? "Salvando..." : "Salvar"}
              </button>
            </div>
          </form>
        ) : null}
      </Modal>

      <Modal
        open={confirmacao !== null}
        title={
          confirmacao?.acao === "bloquear"
            ? "Bloquear funcionário"
            : confirmacao?.acao === "link-senha"
              ? "Link de senha"
              : "Encerrar sessões"
        }
        onClose={() => setConfirmacao(null)}
      >
        {confirmacao ? (
          <div className="space-y-4 text-sm">
            <p>
              {confirmacao.acao === "bloquear"
                ? `${confirmacao.alvo.nome} perde o acesso a esta empresa agora, e as sessões abertas são encerradas. Você pode reativar depois.`
                : confirmacao.acao === "link-senha"
                  ? `Um link de uso único será ${confirmacao.alvo.gerenciadoPelaPlataforma ? `enviado para ${confirmacao.alvo.login}, para ${confirmacao.alvo.nome}` : `gerado para ${confirmacao.alvo.nome}`} definir uma senha nova. Links anteriores deixam de valer. A senha atual continua funcionando até o link ser usado.`
                  : confirmacao.alvo.voce
                    ? "Suas outras sessões (outros aparelhos ou navegadores) serão encerradas. Esta continua aberta."
                    : `${confirmacao.alvo.nome} precisará entrar de novo em todos os aparelhos.`}
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => setConfirmacao(null)} className={botaoSecundario}>Cancelar</button>
              <button
                type="button"
                disabled={executar.isPending}
                onClick={() => executar.mutate(confirmacao)}
                className={confirmacao.acao === "bloquear" ? `${botao} bg-red-600 font-semibold text-white hover:bg-red-700` : botaoPrimario}
              >
                {executar.isPending
                  ? "Aguarde..."
                  : confirmacao.acao === "bloquear"
                    ? "Bloquear acesso"
                    : confirmacao.acao === "link-senha"
                      ? confirmacao.alvo.gerenciadoPelaPlataforma
                        ? "Enviar link"
                        : "Gerar link"
                      : "Encerrar sessões"}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal open={linkGerado !== null} title="Link de acesso" onClose={() => setLinkGerado(null)}>
        {linkGerado ? <LinkParaEntregar nome={linkGerado.nome} login={linkGerado.login} link={linkGerado.link} fechar={() => setLinkGerado(null)} /> : null}
      </Modal>
    </div>
  );
}

function LinkParaEntregar({ nome, login, link, fechar }: { nome: string; login: string; link: LinkEntregue; fechar: () => void }) {
  const toast = useToast();
  const endereco = `${window.location.origin}${link.caminho}`;
  async function copiar() {
    try {
      await navigator.clipboard.writeText(endereco);
      toast.push("success", "Link copiado.");
    } catch {
      toast.push("error", "Não foi possível copiar. Selecione o texto e copie manualmente.");
    }
  }
  return (
    <div className="space-y-4 text-sm">
      <p>
        {link.finalidade === "CONVITE"
          ? `Envie este convite a ${nome} para criar a senha de acesso.`
          : `Envie este link a ${nome} para definir uma senha nova.`}{" "}
        Ele vale até <strong>{formatDateTime(link.expiraEm)}</strong> e só pode ser usado uma vez.
      </p>
      <p>
        Login para entrar no PDV: <strong className="break-all font-mono">{login}</strong>
      </p>
      {link.emailEnviado ? (
        <p className="rounded-xl bg-emerald-50 px-3 py-2 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100">
          Também enviamos o link para o e-mail do funcionário.
        </p>
      ) : null}
      <div className="flex gap-2">
        <label htmlFor="link-gerado" className="sr-only">Link de acesso</label>
        <input id="link-gerado" readOnly value={endereco} onFocus={(e) => e.currentTarget.select()} className={`${campo} mt-0 font-mono text-xs`} />
        <button type="button" onClick={() => void copiar()} className={botaoSecundario} aria-label="Copiar link">
          <Copy className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <p className="text-xs text-zinc-500">
        Por segurança, o link não aparece de novo depois que esta janela for fechada. Se perder, gere outro.
      </p>
      <div className="flex justify-end">
        <button type="button" onClick={fechar} className={botaoPrimario}>Concluir</button>
      </div>
    </div>
  );
}
