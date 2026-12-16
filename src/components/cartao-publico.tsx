"use client";

import { ThemeToggle } from "@/components/theme-toggle";

/** Moldura das páginas públicas (login, recuperação e definição de senha). */
export function CartaoPublico({
  titulo,
  children,
}: {
  titulo: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <div className="flex items-center justify-end gap-2 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <span className="text-xs text-zinc-500">Tema</span>
        <ThemeToggle />
      </div>
      <main className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-600 text-sm font-bold text-white">
              PDV
            </div>
            <div>
              <h1 className="text-lg font-semibold">{titulo}</h1>
              <p className="text-xs text-zinc-500">PDV Comércio</p>
            </div>
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}

export const campoPublico =
  "mt-1 w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-950";
export const rotuloPublico = "text-xs font-medium text-zinc-600 dark:text-zinc-400";
export const botaoPublico =
  "w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60";
export const erroPublico =
  "rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-100";
export const avisoPublico =
  "rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-100";
