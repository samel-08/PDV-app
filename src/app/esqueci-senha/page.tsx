"use client";

import Link from "next/link";
import { useState } from "react";
import {
  avisoPublico,
  botaoPublico,
  campoPublico,
  CartaoPublico,
  erroPublico,
  rotuloPublico,
} from "@/components/cartao-publico";

export default function EsqueciSenhaPage() {
  const [login, setLogin] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const [resposta, setResposta] = useState("");

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    setErro("");
    setEnviando(true);
    try {
      const r = await fetch("/api/auth/senha/solicitar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ login }),
      });
      const corpo = await r.json().catch(() => ({}));
      if (!r.ok) {
        setErro(corpo.error ?? "Não foi possível enviar o pedido. Tente novamente.");
        return;
      }
      setResposta(corpo.mensagem ?? "Pedido recebido.");
    } catch {
      setErro("Não foi possível conectar. Verifique a internet e tente novamente.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <CartaoPublico titulo="Esqueci minha senha">
      {resposta ? (
        <div className="mt-6 space-y-4">
          <p role="status" className={avisoPublico}>
            {resposta}
          </p>
          <Link href="/login" className="block text-center text-sm font-medium text-emerald-700 hover:underline dark:text-emerald-400">
            Voltar para o login
          </Link>
        </div>
      ) : (
        <form className="mt-6 space-y-4" onSubmit={enviar}>
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            Informe o e-mail que você usa para entrar. Se ele estiver cadastrado, enviaremos um link para criar uma senha nova.
          </p>
          <div>
            <label htmlFor="esqueci-login" className={rotuloPublico}>
              Usuário ou e-mail
            </label>
            <input
              id="esqueci-login"
              required
              maxLength={254}
              value={login}
              onChange={(e) => setLogin(e.target.value)}
              autoComplete="username"
              className={campoPublico}
            />
          </div>
          {erro ? (
            <p role="alert" className={erroPublico}>
              {erro}
            </p>
          ) : null}
          <button type="submit" disabled={enviando} className={botaoPublico}>
            {enviando ? "Enviando..." : "Enviar link"}
          </button>
          <p className="text-center text-xs text-zinc-500">
            Seu login não é um e-mail? Peça ao administrador da loja um link de acesso.
          </p>
          <Link href="/login" className="block text-center text-sm font-medium text-emerald-700 hover:underline dark:text-emerald-400">
            Voltar para o login
          </Link>
        </form>
      )}
    </CartaoPublico>
  );
}
