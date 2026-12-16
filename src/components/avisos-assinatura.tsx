"use client";

import Link from "next/link";
import { Bell } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "@/components/session-gate";
import { formatDateTime } from "@/lib/format";

type Aviso = {
  id: string;
  tipo: string;
  titulo: string;
  mensagem: string;
  link: string | null;
  criadaEm: string;
  lidaEm: string | null;
};

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { ...init, headers: { "content-type": "application/json" } });
  const corpo = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(corpo.error ?? "Não foi possível carregar os avisos.");
  return corpo as T;
}

/** Sino de avisos de vencimento da assinatura (administrador e gerente). */
export function AvisosAssinatura() {
  const session = useSession();
  const habilitado = session?.cargo === "ADMINISTRADOR" || session?.cargo === "GERENTE";
  const client = useQueryClient();
  const [aberto, setAberto] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const consulta = useQuery({
    queryKey: ["avisos-assinatura"],
    queryFn: () => api<{ naoLidas: number; avisos: Aviso[] }>("/api/notificacoes"),
    enabled: habilitado,
    refetchInterval: 5 * 60_000,
    staleTime: 60_000,
  });
  const marcar = useMutation({
    mutationFn: (ids?: string[]) =>
      api<{ marcadas: number }>("/api/notificacoes/lidas", {
        method: "POST",
        body: JSON.stringify(ids ? { ids } : {}),
      }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["avisos-assinatura"] }),
  });

  useEffect(() => {
    if (!aberto) return;
    const tecla = (e: KeyboardEvent) => e.key === "Escape" && setAberto(false);
    const clique = (e: MouseEvent) => {
      if (area.current && !area.current.contains(e.target as Node)) setAberto(false);
    };
    window.addEventListener("keydown", tecla);
    window.addEventListener("mousedown", clique);
    return () => {
      window.removeEventListener("keydown", tecla);
      window.removeEventListener("mousedown", clique);
    };
  }, [aberto]);

  if (!habilitado) return null;
  const naoLidas = consulta.data?.naoLidas ?? 0;
  const avisos = consulta.data?.avisos ?? [];

  return (
    <div className="relative" ref={area}>
      <button
        type="button"
        onClick={() => setAberto((v) => !v)}
        aria-expanded={aberto}
        aria-haspopup="dialog"
        aria-label={naoLidas ? `Avisos: ${naoLidas} não lido(s)` : "Avisos"}
        title="Avisos da assinatura"
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-200 text-zinc-800 hover:bg-zinc-50 dark:border-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-900"
      >
        <Bell className="h-4 w-4" aria-hidden />
        {naoLidas ? (
          <span className="absolute -right-1 -top-1 min-w-[1.1rem] rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-[1.1rem] text-white">
            {naoLidas > 9 ? "9+" : naoLidas}
          </span>
        ) : null}
      </button>
      {aberto ? (
        <div
          role="dialog"
          aria-label="Avisos da assinatura"
          className="absolute right-0 top-11 z-50 w-[min(92vw,22rem)] overflow-hidden rounded-2xl border border-zinc-200 bg-white text-sm shadow-xl dark:border-zinc-800 dark:bg-zinc-950"
        >
          <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-2.5 dark:border-zinc-800">
            <span className="font-semibold">Avisos</span>
            {naoLidas ? (
              <button
                type="button"
                disabled={marcar.isPending}
                onClick={() => marcar.mutate(undefined)}
                className="text-xs font-medium text-emerald-700 hover:underline disabled:opacity-60 dark:text-emerald-400"
              >
                Marcar todos como lidos
              </button>
            ) : null}
          </div>
          <div className="max-h-[60dvh] overflow-y-auto">
            {consulta.isLoading ? (
              <p className="px-4 py-6 text-zinc-500" role="status">Carregando avisos...</p>
            ) : consulta.isError ? (
              <div className="space-y-2 px-4 py-4" role="alert">
                <p className="text-red-700 dark:text-red-300">{(consulta.error as Error).message}</p>
                <button type="button" onClick={() => void consulta.refetch()} className="text-xs font-medium underline">
                  Tentar de novo
                </button>
              </div>
            ) : avisos.length === 0 ? (
              <p className="px-4 py-6 text-zinc-500">Nenhum aviso.</p>
            ) : (
              <ul className="divide-y divide-zinc-100 dark:divide-zinc-900">
                {avisos.map((aviso) => (
                  <li key={aviso.id} className={`px-4 py-3 ${aviso.lidaEm ? "opacity-70" : ""}`}>
                    <p className={aviso.lidaEm ? "font-medium" : "font-semibold"}>
                      {aviso.lidaEm ? null : <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-red-600 align-middle" aria-label="não lido" />}
                      {aviso.titulo}
                    </p>
                    <p className="mt-0.5 text-zinc-600 dark:text-zinc-400">{aviso.mensagem}</p>
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
                      <span>{formatDateTime(aviso.criadaEm)}</span>
                      {aviso.link ? (
                        <Link
                          href={aviso.link}
                          onClick={() => {
                            if (!aviso.lidaEm) marcar.mutate([aviso.id]);
                            setAberto(false);
                          }}
                          className="rounded-lg bg-emerald-600 px-2.5 py-1 font-semibold text-white hover:bg-emerald-700"
                        >
                          Pagar agora
                        </Link>
                      ) : session?.cargo === "GERENTE" ? (
                        <span>Avise o administrador da empresa.</span>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
