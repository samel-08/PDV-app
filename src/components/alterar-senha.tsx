"use client";

import { useState } from "react";
import { Modal } from "@/components/modal";
import { useToast } from "@/contexts/toast-context";

const campo =
  "mt-1 w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-950";

/** Troca da própria senha (qualquer cargo); as outras sessões da conta são encerradas. */
export function AlterarSenha({ aberto, fechar }: { aberto: boolean; fechar: () => void }) {
  const toast = useToast();
  const [senhaAtual, setSenhaAtual] = useState("");
  const [novaSenha, setNovaSenha] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");

  function limparEFechar() {
    setSenhaAtual("");
    setNovaSenha("");
    setConfirmacao("");
    setErro("");
    fechar();
  }

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    setErro("");
    if (novaSenha.length < 12) return setErro("A senha nova precisa ter pelo menos 12 caracteres.");
    if (novaSenha !== confirmacao) return setErro("As duas senhas novas não são iguais.");
    setEnviando(true);
    try {
      const r = await fetch("/api/conta/senha", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ senhaAtual, novaSenha }),
      });
      const corpo = await r.json().catch(() => ({}));
      if (!r.ok) {
        setErro(corpo.error ?? "Não foi possível alterar a senha.");
        return;
      }
      toast.push(
        "success",
        corpo.outrasSessoesEncerradas
          ? `Senha alterada. ${corpo.outrasSessoesEncerradas} outra(s) sessão(ões) foram encerradas.`
          : "Senha alterada.",
      );
      limparEFechar();
    } catch {
      setErro("Não foi possível conectar. Tente novamente.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Modal open={aberto} title="Alterar minha senha" onClose={limparEFechar}>
      <form className="space-y-4" onSubmit={salvar}>
        <div>
          <label htmlFor="senha-atual" className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
            Senha atual
          </label>
          <input
            id="senha-atual"
            type="password"
            required
            autoComplete="current-password"
            value={senhaAtual}
            onChange={(e) => setSenhaAtual(e.target.value)}
            className={campo}
          />
        </div>
        <div>
          <label htmlFor="senha-nova" className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
            Senha nova (mínimo 12 caracteres)
          </label>
          <input
            id="senha-nova"
            type="password"
            required
            minLength={12}
            maxLength={256}
            autoComplete="new-password"
            value={novaSenha}
            onChange={(e) => setNovaSenha(e.target.value)}
            className={campo}
          />
        </div>
        <div>
          <label htmlFor="senha-confirmacao" className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
            Repita a senha nova
          </label>
          <input
            id="senha-confirmacao"
            type="password"
            required
            minLength={12}
            maxLength={256}
            autoComplete="new-password"
            value={confirmacao}
            onChange={(e) => setConfirmacao(e.target.value)}
            className={campo}
          />
        </div>
        {erro ? (
          <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-100">
            {erro}
          </p>
        ) : null}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={limparEFechar}
            className="rounded-xl border border-zinc-200 px-4 py-2.5 text-sm font-medium hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={enviando}
            className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            {enviando ? "Salvando..." : "Salvar senha"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
