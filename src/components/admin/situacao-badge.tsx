import type { Situacao } from "@/components/admin/admin-api";

const estilos: Record<Situacao["estado"], [string, string]> = {
  ATIVA: ["Ativa", "bg-emerald-50 text-emerald-800 ring-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:ring-emerald-900"],
  A_VENCER: ["A vencer", "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:ring-amber-900"],
  EM_TOLERANCIA: ["Em tolerância", "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:ring-amber-900"],
  VENCIDA: ["Vencida", "bg-red-50 text-red-800 ring-red-200 dark:bg-red-950/40 dark:text-red-200 dark:ring-red-900"],
  SUSPENSA: ["Suspensa", "bg-red-50 text-red-800 ring-red-200 dark:bg-red-950/40 dark:text-red-200 dark:ring-red-900"],
  CANCELADA: ["Cancelada", "bg-zinc-100 text-zinc-700 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-800"],
  SEM_LICENCA: ["Sem licença", "bg-zinc-100 text-zinc-700 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-800"],
};

export function SituacaoBadge({ situacao }: { situacao: Situacao }) {
  const [rotulo, classe] = estilos[situacao.estado];
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${classe}`}
      data-estado={situacao.estado}
    >
      {rotulo}
      {situacao.restrita ? " · restrita" : ""}
    </span>
  );
}
