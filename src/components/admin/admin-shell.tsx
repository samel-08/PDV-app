"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { LogOut, ShieldCheck } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { ThemeToggle } from "@/components/theme-toggle";
import { adminApi } from "@/components/admin/admin-api";

const LINKS = [
  { href: "/admin", rotulo: "Empresas" },
  { href: "/admin/configuracoes", rotulo: "Regras de cobrança" },
  { href: "/admin/seguranca", rotulo: "Segurança" },
];
type AdminLogado = {
  nome: string;
  email: string;
  segundoFator: { ativo: boolean; obrigatorio: boolean };
};

/** Casca do painel da plataforma: separada do AppShell e da sessão das lojas. */
export function AdminShell({ children }: { children: React.ReactNode }) {
  const client = useQueryClient();
  const pathname = usePathname();
  const [admin, setAdmin] = useState<AdminLogado | null>(null);
  const [falha, setFalha] = useState("");
  const [tentativa, setTentativa] = useState(0);
  useEffect(() => {
    let cancelado = false;
    setFalha("");
    adminApi<AdminLogado>("/api/admin/auth/me")
      .then((dados) => {
        if (cancelado) return;
        setAdmin(dados);
        // Obrigatória e ainda não ativada: o painel só abre a tela de cadastro.
        if (dados.segundoFator.obrigatorio && !dados.segundoFator.ativo && pathname !== "/admin/seguranca")
          window.location.replace("/admin/seguranca");
      })
      .catch((error: Error) => {
        // 401 já redireciona ao login; 403, rede ou servidor mostram o motivo (sem carregar para sempre).
        if (!cancelado) setFalha(error.message || "Não foi possível abrir o painel.");
      });
    return () => {
      cancelado = true;
    };
  }, [tentativa, pathname]);
  async function sair() {
    await fetch("/api/admin/auth/logout", { method: "POST" }).catch(() => undefined);
    client.clear();
    window.location.replace("/admin/login");
  }
  if (falha && !admin)
    return (
      <div className="mx-auto max-w-lg space-y-4 p-8" role="alert">
        <h1 className="text-xl font-semibold">Painel indisponível</h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">{falha}</p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setTentativa((n) => n + 1)}
            className="rounded-xl bg-zinc-900 px-4 py-2 text-sm font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900"
          >
            Tentar novamente
          </button>
          <button
            type="button"
            onClick={() => void sair()}
            className="rounded-xl border border-zinc-200 px-4 py-2 text-sm font-semibold dark:border-zinc-800"
          >
            Entrar com outra conta
          </button>
        </div>
      </div>
    );
  if (!admin)
    return (
      <p className="p-8 text-sm" role="status" aria-live="polite">
        Carregando painel da plataforma...
      </p>
    );
  return (
    <div className="flex min-h-dvh flex-col bg-zinc-50 dark:bg-zinc-950">
      <header className="sticky top-0 z-40 flex items-center gap-3 border-b border-zinc-200 bg-white/95 px-4 py-2.5 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95">
        <Link href="/admin" className="flex min-w-0 flex-1 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold leading-tight">
              PDV Comércio · Plataforma
            </div>
            <div className="truncate text-xs text-zinc-500">{admin.nome} · super admin</div>
          </div>
        </Link>
        <nav aria-label="Painel" className="hidden items-center gap-1 text-sm sm:flex">
          {LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              aria-current={pathname === link.href ? "page" : undefined}
              className={
                pathname === link.href
                  ? "rounded-lg bg-zinc-900 px-3 py-1.5 font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
                  : "rounded-lg px-3 py-1.5 text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
              }
            >
              {link.rotulo}
            </Link>
          ))}
        </nav>
        <ThemeToggle />
        <button
          type="button"
          onClick={() => void sair()}
          className="inline-flex h-9 items-center gap-1 rounded-lg border border-zinc-200 px-2.5 text-xs font-semibold hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900"
        >
          <LogOut className="h-4 w-4" />
          <span className="hidden sm:inline">Sair</span>
        </button>
      </header>
      <nav aria-label="Painel" className="flex gap-1 overflow-x-auto border-b border-zinc-200 bg-white px-4 py-2 text-sm sm:hidden dark:border-zinc-800 dark:bg-zinc-950">
        {LINKS.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            aria-current={pathname === link.href ? "page" : undefined}
            className={
              pathname === link.href
                ? "shrink-0 rounded-lg bg-zinc-900 px-3 py-1.5 font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
                : "shrink-0 rounded-lg px-3 py-1.5 text-zinc-700 dark:text-zinc-300"
            }
          >
            {link.rotulo}
          </Link>
        ))}
      </nav>
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">{children}</main>
    </div>
  );
}
