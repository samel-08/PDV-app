"use client";

import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { botaoPrimario, campo, rotulo } from "@/components/admin/admin-api";

export default function AdminLoginPage() {
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  // Segunda etapa: código do aplicativo autenticador ou de recuperação.
  const [etapa, setEtapa] = useState<"senha" | "codigo">("senha");
  const [usarRecuperacao, setUsarRecuperacao] = useState(false);
  const [codigo, setCodigo] = useState("");

  async function enviar(url: string, corpo: unknown) {
    setError("");
    setLoading(true);
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(corpo),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        if (j.codigo === "SEGUNDA_ETAPA_EXPIRADA") {
          setEtapa("senha");
          setCodigo("");
        }
        setError(j.error ?? "Não foi possível entrar.");
        return;
      }
      if (j.segundoFator) {
        setEtapa("codigo");
        setSenha("");
        return;
      }
      // Código de recuperação usado: a tela de segurança mostra quantos restam.
      window.location.replace(j.metodo === "RECUPERACAO" ? "/admin/seguranca?recuperacao=1" : "/admin");
    } catch {
      setError("Não foi possível conectar. Tente novamente.");
    } finally {
      setLoading(false);
    }
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (etapa === "senha") return void enviar("/api/admin/auth/login", { email, senha });
    return void enviar(
      "/api/admin/auth/segundo-fator",
      usarRecuperacao ? { codigoRecuperacao: codigo } : { codigo: codigo.replace(/\s/g, "") },
    );
  }

  return (
    <div className="flex min-h-dvh flex-col bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <div className="flex items-center justify-end gap-2 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <span className="text-xs text-zinc-500">Tema</span>
        <ThemeToggle />
      </div>
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-lg font-semibold">Painel da plataforma</h1>
              <p className="text-xs text-zinc-500">Acesso restrito à administração do PDV Comércio</p>
            </div>
          </div>
          <form className="mt-6 space-y-4" onSubmit={onSubmit}>
            {etapa === "codigo" ? (
              <>
                <div>
                  <label htmlFor="admin-codigo" className={rotulo}>
                    {usarRecuperacao ? "Código de recuperação" : "Código do aplicativo autenticador"}
                  </label>
                  <input
                    id="admin-codigo"
                    required
                    autoFocus
                    value={codigo}
                    onChange={(e) => setCodigo(e.target.value)}
                    autoComplete="one-time-code"
                    inputMode={usarRecuperacao ? "text" : "numeric"}
                    maxLength={usarRecuperacao ? 20 : 6}
                    pattern={usarRecuperacao ? undefined : "\\d{6}"}
                    placeholder={usarRecuperacao ? "XXXXX-XXXXX" : "6 dígitos"}
                    className={`${campo} font-mono tracking-widest`}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setUsarRecuperacao((v) => !v);
                    setCodigo("");
                    setError("");
                  }}
                  className="text-xs font-medium text-zinc-600 underline dark:text-zinc-400"
                >
                  {usarRecuperacao ? "Usar o código do aplicativo" : "Perdi o aparelho: usar um código de recuperação"}
                </button>
              </>
            ) : null}
            <div hidden={etapa === "codigo"}>
              <label htmlFor="admin-email" className={rotulo}>Login</label>
              <input
                id="admin-email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="username"
                className={campo}
              />
            </div>
            <div hidden={etapa === "codigo"}>
              <label htmlFor="admin-senha" className={rotulo}>Senha</label>
              <input
                id="admin-senha"
                required={etapa === "senha"}
                type="password"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
                autoComplete="current-password"
                className={campo}
              />
            </div>
            {error ? (
              <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-100">
                {error}
              </div>
            ) : null}
            <button type="submit" disabled={loading} className={`w-full ${botaoPrimario}`}>
              {loading ? "Conferindo..." : etapa === "codigo" ? "Confirmar código" : "Entrar no painel"}
            </button>
            <p className="text-center text-xs text-zinc-500">
              Lojistas e funcionários entram em{" "}
              <a className="underline" href="/login">/login</a>.
            </p>
          </form>
        </div>
      </div>
    </div>
  );
}
