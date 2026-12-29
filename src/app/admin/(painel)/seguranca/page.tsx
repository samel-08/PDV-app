"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Download, KeyRound, ShieldCheck } from "lucide-react";
import { useToast } from "@/contexts/toast-context";
import { QrCode } from "@/components/qr-code";
import {
  adminApi,
  botaoPrimario,
  botaoSecundario,
  campo,
  cartao,
  formatarDataHora,
  rotulo,
} from "@/components/admin/admin-api";

type Estado = {
  ativo: boolean;
  ativadoEm: string | null;
  codigosRestantes: number;
  obrigatorio: boolean;
  disponivel: boolean;
};

function CodigosRecuperacao({ codigos, concluir }: { codigos: string[]; concluir: () => void }) {
  const toast = useToast();
  const [guardou, setGuardou] = useState(false);
  const texto = `Códigos de recuperação do painel PDV Comércio\nCada código vale uma única vez.\n\n${codigos.join("\n")}\n`;
  async function copiar() {
    try {
      await navigator.clipboard.writeText(texto);
      toast.push("success", "Códigos copiados.");
    } catch {
      toast.push("error", "Não foi possível copiar. Selecione e copie manualmente.");
    }
  }
  function baixar() {
    const url = URL.createObjectURL(new Blob([texto], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "pdv-codigos-recuperacao.txt";
    link.click();
    URL.revokeObjectURL(url);
  }
  return (
    <div className="space-y-4">
      <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
        Guarde estes códigos fora do celular (gerenciador de senhas ou papel em local seguro). Eles só aparecem agora; cada um
        permite entrar uma vez se você perder o aparelho.
      </p>
      <ul className="grid grid-cols-2 gap-2 font-mono text-sm" aria-label="Códigos de recuperação">
        {codigos.map((c) => (
          <li key={c} className="rounded-lg border border-zinc-200 px-3 py-2 text-center dark:border-zinc-800">
            {c}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void copiar()} className={`${botaoSecundario} inline-flex items-center gap-1.5`}>
          <Copy className="h-3.5 w-3.5" aria-hidden /> Copiar
        </button>
        <button type="button" onClick={baixar} className={`${botaoSecundario} inline-flex items-center gap-1.5`}>
          <Download className="h-3.5 w-3.5" aria-hidden /> Baixar arquivo
        </button>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={guardou} onChange={(e) => setGuardou(e.target.checked)} />
        Guardei os códigos em local seguro
      </label>
      <button type="button" disabled={!guardou} onClick={concluir} className={botaoPrimario}>
        Concluir
      </button>
    </div>
  );
}

export default function SegurancaPage() {
  const toast = useToast();
  const client = useQueryClient();
  const [usouRecuperacao, setUsouRecuperacao] = useState(false);
  useEffect(() => {
    setUsouRecuperacao(new URLSearchParams(window.location.search).has("recuperacao"));
  }, []);
  const estado = useQuery({
    queryKey: ["admin", "2fa"],
    queryFn: () => adminApi<Estado>("/api/admin/seguranca/2fa"),
  });
  const [cadastro, setCadastro] = useState<{ segredo: string; uri: string } | null>(null);
  const [codigo, setCodigo] = useState("");
  const [codigosNovos, setCodigosNovos] = useState<string[] | null>(null);
  const [desativando, setDesativando] = useState(false);
  const [senha, setSenha] = useState("");
  const atualizar = () => void client.invalidateQueries({ queryKey: ["admin", "2fa"] });

  const iniciar = useMutation({
    mutationFn: () => adminApi<{ segredo: string; uri: string }>("/api/admin/seguranca/2fa/iniciar", { method: "POST" }),
    onSuccess: (dados) => {
      setCadastro(dados);
      setCodigo("");
    },
    onError: (e: Error) => toast.push("error", e.message),
  });
  const ativar = useMutation({
    mutationFn: () =>
      adminApi<{ codigosRecuperacao: string[] }>("/api/admin/seguranca/2fa/ativar", {
        method: "POST",
        body: JSON.stringify({ codigo: codigo.replace(/\s/g, "") }),
      }),
    onSuccess: (dados) => {
      setCadastro(null);
      setCodigo("");
      setCodigosNovos(dados.codigosRecuperacao);
      toast.push("success", "Verificação em duas etapas ativada. Outras sessões do painel foram encerradas.");
      atualizar();
    },
  });
  const regenerar = useMutation({
    mutationFn: () =>
      adminApi<{ codigosRecuperacao: string[] }>("/api/admin/seguranca/2fa/codigos", {
        method: "POST",
        body: JSON.stringify({ codigo: codigo.replace(/\s/g, "") }),
      }),
    onSuccess: (dados) => {
      setCodigo("");
      setCodigosNovos(dados.codigosRecuperacao);
      atualizar();
    },
  });
  const desativar = useMutation({
    mutationFn: () =>
      adminApi<Estado>("/api/admin/seguranca/2fa/desativar", {
        method: "POST",
        body: JSON.stringify({ senha, codigo: codigo.replace(/\s/g, "") }),
      }),
    onSuccess: () => {
      setSenha("");
      setCodigo("");
      setDesativando(false);
      toast.push("success", "Verificação em duas etapas desativada.");
      atualizar();
    },
  });

  const dados = estado.data;
  const erroAcao = (ativar.error ?? regenerar.error ?? desativar.error) as Error | null;

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Segurança da conta</h1>
        <p className="text-sm text-zinc-500">Verificação em duas etapas com aplicativo autenticador (TOTP).</p>
      </header>

      {usouRecuperacao && dados ? (
        <p role="status" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
          Você entrou com um código de recuperação. Restam {dados.codigosRestantes}. Se perdeu o aparelho, desative e cadastre
          o novo, ou gere novos códigos.
        </p>
      ) : null}
      {dados?.obrigatorio && !dados.ativo ? (
        <p role="alert" className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
          A verificação em duas etapas é obrigatória nesta instalação. Ative-a para continuar usando o painel.
        </p>
      ) : null}
      {estado.isError ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl bg-red-50 p-4 text-sm text-red-900 dark:bg-red-950/40 dark:text-red-100">
          <span>{(estado.error as Error).message}</span>
          <button type="button" onClick={() => void estado.refetch()} className="underline">Tentar de novo</button>
        </div>
      ) : null}
      {!dados && !estado.isError ? <p className="text-sm text-zinc-500" role="status">Carregando...</p> : null}

      {codigosNovos ? (
        <section className={cartao}>
          <h2 className="mb-3 font-semibold">Códigos de recuperação</h2>
          <CodigosRecuperacao codigos={codigosNovos} concluir={() => setCodigosNovos(null)} />
        </section>
      ) : dados && !dados.disponivel ? (
        <p className={`${cartao} text-sm`}>
          O servidor ainda não tem a chave de dados (PDV_CHAVE_DADOS, 32 caracteres ou mais) configurada. Sem ela a verificação em
          duas etapas fica indisponível.
        </p>
      ) : dados && !dados.ativo ? (
        <section className={`${cartao} space-y-4`}>
          {!cadastro ? (
            <>
              <p className="text-sm">
                Além da senha, o painel pedirá um código de 6 dígitos gerado no seu celular por um aplicativo autenticador
                (Google Authenticator, Microsoft Authenticator, Authy, 1Password e similares).
              </p>
              <button type="button" disabled={iniciar.isPending} onClick={() => iniciar.mutate()} className={`${botaoPrimario} inline-flex items-center gap-2`}>
                <ShieldCheck className="h-4 w-4" aria-hidden />
                {iniciar.isPending ? "Preparando..." : "Configurar aplicativo autenticador"}
              </button>
            </>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                ativar.mutate();
              }}
            >
              <ol className="list-decimal space-y-2 pl-5 text-sm">
                <li>
                  No aplicativo, adicione uma conta e leia o QR Code. Se não puder ler, digite a chave abaixo (tipo: baseada
                  em tempo).{" "}
                  <a href={cadastro.uri} className="font-medium underline">Abrir no aplicativo deste aparelho</a>
                </li>
                <li>Digite o código de 6 dígitos que o aplicativo mostrar.</li>
              </ol>
              <QrCode texto={cadastro.uri} titulo="QR Code do autenticador" />
              <p className="break-all rounded-xl bg-zinc-100 px-3 py-2 font-mono text-sm tracking-wider dark:bg-zinc-900" aria-label="Chave do autenticador">
                {cadastro.segredo.match(/.{1,4}/g)?.join(" ")}
              </p>
              <div>
                <label htmlFor="codigo-ativacao" className={rotulo}>Código do aplicativo</label>
                <input
                  id="codigo-ativacao"
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={7}
                  value={codigo}
                  onChange={(e) => setCodigo(e.target.value)}
                  className={`${campo} font-mono tracking-widest`}
                />
              </div>
              {ativar.isError ? <p role="alert" className="text-sm text-red-700 dark:text-red-300">{(ativar.error as Error).message}</p> : null}
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={ativar.isPending} className={botaoPrimario}>
                  {ativar.isPending ? "Conferindo..." : "Ativar"}
                </button>
                <button type="button" onClick={() => setCadastro(null)} className={botaoSecundario}>Cancelar</button>
              </div>
            </form>
          )}
        </section>
      ) : dados ? (
        <section className={`${cartao} space-y-4`}>
          <p className="flex items-center gap-2 text-sm">
            <ShieldCheck className="h-5 w-5 text-emerald-600" aria-hidden />
            Ativa desde {formatarDataHora(dados.ativadoEm)}. Códigos de recuperação restantes: <strong>{dados.codigosRestantes}</strong>.
          </p>
          <div>
            <label htmlFor="codigo-acao" className={rotulo}>Código atual do aplicativo (para gerar códigos ou desativar)</label>
            <input
              id="codigo-acao"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={7}
              value={codigo}
              onChange={(e) => setCodigo(e.target.value)}
              className={`${campo} font-mono tracking-widest`}
            />
          </div>
          {desativando ? (
            <div>
              <label htmlFor="senha-desativar" className={rotulo}>Sua senha</label>
              <input
                id="senha-desativar"
                type="password"
                autoComplete="current-password"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
                className={campo}
              />
            </div>
          ) : null}
          {erroAcao ? <p role="alert" className="text-sm text-red-700 dark:text-red-300">{erroAcao.message}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!codigo || regenerar.isPending}
              onClick={() => regenerar.mutate()}
              className={`${botaoSecundario} inline-flex items-center gap-1.5`}
            >
              <KeyRound className="h-3.5 w-3.5" aria-hidden /> Gerar novos códigos de recuperação
            </button>
            {desativando ? (
              <button
                type="button"
                disabled={!codigo || !senha || desativar.isPending}
                onClick={() => desativar.mutate()}
                className="rounded-xl bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                Confirmar desativação
              </button>
            ) : (
              <button type="button" onClick={() => setDesativando(true)} className={botaoSecundario}>
                Desativar
              </button>
            )}
          </div>
          {dados.obrigatorio ? (
            <p className="text-xs text-zinc-500">Obrigatória nesta instalação: se desativar, será preciso cadastrar de novo para usar o painel.</p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
