"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  avisoPublico,
  botaoPublico,
  campoPublico,
  CartaoPublico,
  erroPublico,
  rotuloPublico,
} from "@/components/cartao-publico";

type EstadoLink =
  | { estado: "carregando" }
  | { estado: "invalido"; motivo: string }
  | { estado: "valido"; finalidade: "CONVITE" | "REDEFINICAO"; login: string; nome: string }
  | { estado: "concluido"; login: string };

/** O token chega no fragmento (#token=...), que o navegador não envia ao servidor. */
function lerToken() {
  return new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
}

export default function RedefinirSenhaPage() {
  const [token, setToken] = useState("");
  const [link, setLink] = useState<EstadoLink>({ estado: "carregando" });
  const [senha, setSenha] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");

  useEffect(() => {
    const valor = lerToken();
    setToken(valor);
    if (!valor) {
      setLink({ estado: "invalido", motivo: "Abra o link completo recebido por e-mail ou do administrador da loja." });
      return;
    }
    let cancelado = false;
    (async () => {
      try {
        const r = await fetch("/api/auth/senha/validar", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: valor }),
        });
        const corpo = await r.json().catch(() => ({}));
        if (cancelado) return;
        if (!r.ok) {
          setLink({ estado: "invalido", motivo: corpo.error ?? "Não foi possível conferir o link." });
        } else if (!corpo.valido) {
          setLink({ estado: "invalido", motivo: "Este link é inválido, já foi usado ou expirou." });
        } else {
          setLink({ estado: "valido", finalidade: corpo.finalidade, login: corpo.login, nome: corpo.nome });
        }
      } catch {
        if (!cancelado)
          setLink({ estado: "invalido", motivo: "Não foi possível conectar. Recarregue a página para tentar de novo." });
      }
    })();
    return () => {
      cancelado = true;
    };
  }, []);

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    setErro("");
    if (senha.length < 12) return setErro("A senha precisa ter pelo menos 12 caracteres.");
    if (senha !== confirmacao) return setErro("As duas senhas não são iguais.");
    setEnviando(true);
    try {
      const r = await fetch("/api/auth/senha/redefinir", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, senha }),
      });
      const corpo = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (corpo.codigo === "LINK_INVALIDO") setLink({ estado: "invalido", motivo: corpo.error });
        else setErro(corpo.error ?? "Não foi possível salvar a senha.");
        return;
      }
      // O token já foi usado: some da barra de endereço e do histórico.
      window.history.replaceState(null, "", "/redefinir-senha");
      setLink({ estado: "concluido", login: corpo.login });
    } catch {
      setErro("Não foi possível conectar. Tente novamente.");
    } finally {
      setEnviando(false);
    }
  }

  const titulo =
    link.estado === "valido" && link.finalidade === "CONVITE" ? "Criar sua senha" : "Definir senha nova";

  return (
    <CartaoPublico titulo={titulo}>
      {link.estado === "carregando" ? (
        <p className="mt-6 text-sm text-zinc-500" role="status" aria-live="polite">
          Conferindo o link...
        </p>
      ) : link.estado === "invalido" ? (
        <div className="mt-6 space-y-4">
          <p role="alert" className={erroPublico}>
            {link.motivo}
          </p>
          <Link href="/esqueci-senha" className="block text-center text-sm font-medium text-emerald-700 hover:underline dark:text-emerald-400">
            Pedir um link novo
          </Link>
          <Link href="/login" className="block text-center text-sm text-zinc-600 hover:underline dark:text-zinc-400">
            Voltar para o login
          </Link>
        </div>
      ) : link.estado === "concluido" ? (
        <div className="mt-6 space-y-4">
          <p role="status" className={avisoPublico}>
            Senha salva. Entre com o login <strong>{link.login}</strong> e a senha nova. Sessões antigas desta conta foram encerradas.
          </p>
          <Link href="/login" className={`${botaoPublico} block text-center`}>
            Ir para o login
          </Link>
        </div>
      ) : (
        <form className="mt-6 space-y-4" onSubmit={salvar}>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            {link.finalidade === "CONVITE" ? `Bem-vindo(a), ${link.nome}.` : `Olá, ${link.nome}.`} Seu login é{" "}
            <strong className="text-zinc-900 dark:text-zinc-100">{link.login}</strong>.
          </p>
          {/* Ajuda gerenciadores de senha a salvar o par login/senha. */}
          <input type="text" name="username" autoComplete="username" value={link.login} readOnly hidden />
          <div>
            <label htmlFor="nova-senha" className={rotuloPublico}>
              Senha nova (mínimo 12 caracteres)
            </label>
            <input
              id="nova-senha"
              type="password"
              required
              minLength={12}
              maxLength={256}
              autoComplete="new-password"
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
              className={campoPublico}
            />
          </div>
          <div>
            <label htmlFor="confirmar-senha" className={rotuloPublico}>
              Repita a senha nova
            </label>
            <input
              id="confirmar-senha"
              type="password"
              required
              minLength={12}
              maxLength={256}
              autoComplete="new-password"
              value={confirmacao}
              onChange={(e) => setConfirmacao(e.target.value)}
              className={campoPublico}
            />
          </div>
          {erro ? (
            <p role="alert" className={erroPublico}>
              {erro}
            </p>
          ) : null}
          <button type="submit" disabled={enviando} className={botaoPublico}>
            {enviando ? "Salvando..." : "Salvar senha"}
          </button>
          <p className="text-center text-xs text-zinc-500">
            Dica: use uma frase fácil de lembrar e difícil de adivinhar.
          </p>
        </form>
      )}
    </CartaoPublico>
  );
}
