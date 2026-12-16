"use client";

import { useSession, notifySessionChange } from "@/components/session-gate";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Banknote,
  CreditCard,
  FileSpreadsheet,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  ReceiptText,
  Settings,
  ShoppingCart,
  Users,
  X,
} from "lucide-react";
import { useState } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { LicencaAviso } from "@/components/licenca-aviso";
import { AlterarSenha } from "@/components/alterar-senha";
import { AvisosAssinatura } from "@/components/avisos-assinatura";

const nav = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/produtos", label: "Produtos", icon: Package },
  { href: "/estoque", label: "Estoque", icon: Package },
  { href: "/importar-tabela", label: "Importar tabela", icon: FileSpreadsheet },
  { href: "/pdv", label: "PDV / Caixa", icon: ShoppingCart },
  { href: "/caixa", label: "Controle de caixa", icon: Banknote },
  { href: "/historico", label: "Histórico de vendas", icon: ReceiptText },
  { href: "/funcionarios", label: "Funcionários", icon: Users },
  { href: "/configuracoes", label: "Configurações", icon: Settings },
  { href: "/assinatura", label: "Assinatura", icon: CreditCard },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const session = useSession();
  const [menuOpen, setMenuOpen] = useState(false);
  const [trocandoSenha, setTrocandoSenha] = useState(false);

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    setMenuOpen(false);
    notifySessionChange();
    window.location.replace("/login");
  }

  const NavLinks = (
    <nav className="flex flex-1 flex-col gap-1 p-3">
      {nav
        .filter((item) =>
          session?.cargo === "CAIXA"
            ? ["/pdv", "/historico"].includes(item.href)
            : session?.cargo === "GERENTE"
              ? !["/funcionarios", "/configuracoes", "/assinatura"].includes(item.href)
              : true,
        )
        .map((item) => {
          const active = pathname === item.href;
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMenuOpen(false)}
              className={
                active
                  ? "flex items-center gap-3 rounded-xl bg-emerald-600 px-3 py-2.5 text-sm font-medium text-white shadow-sm"
                  : "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800/80"
              }
            >
              <Icon className="h-5 w-5 shrink-0 opacity-90" />
              {item.label}
            </Link>
          );
        })}
    </nav>
  );

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-40 flex items-center gap-3 border-b border-zinc-200 bg-white/95 px-3 py-2.5 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95">
        <button
          type="button"
          onClick={() => setMenuOpen(true)}
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-zinc-200 bg-white text-zinc-800 shadow-sm hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
          aria-label="Abrir menu"
        >
          <Menu className="h-6 w-6" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold leading-tight">
            PDV Comércio
          </div>
          <div className="truncate text-xs text-zinc-500">
            {session?.empresaNome} · {session?.cargo.toLowerCase()}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <AvisosAssinatura />
          <ThemeToggle />
          <button
            type="button"
            onClick={() => setTrocandoSenha(true)}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-200 text-zinc-800 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-900"
            aria-label="Alterar minha senha"
            title="Alterar minha senha"
          >
            <KeyRound className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-zinc-200 px-2.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-900"
          >
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">Sair</span>
          </button>
        </div>
      </header>
      <LicencaAviso />
      <AlterarSenha aberto={trocandoSenha} fechar={() => setTrocandoSenha(false)} />

      {menuOpen ? (
        <div className="fixed inset-0 z-50">
          <button
            type="button"
            className="absolute inset-0 bg-black/45"
            aria-label="Fechar menu"
            onClick={() => setMenuOpen(false)}
          />
          <aside className="absolute left-0 top-0 flex h-full w-[min(88vw,18rem)] flex-col border-r border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-950">
            <div className="flex items-center justify-between border-b border-zinc-200 px-3 py-3 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-600 text-xs font-bold text-white">
                  PDV
                </div>
                <div className="text-sm font-semibold">Menu</div>
              </div>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800"
                aria-label="Fechar"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {NavLinks}
            <div className="mt-auto border-t border-zinc-200 p-3 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="flex w-full items-center gap-3 rounded-xl border border-zinc-200 px-3 py-2.5 text-left text-sm font-semibold text-zinc-800 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-900"
              >
                <LogOut className="h-5 w-5" />
                Sair
              </button>
            </div>
          </aside>
        </div>
      ) : null}

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
        {children}
      </main>
    </div>
  );
}
