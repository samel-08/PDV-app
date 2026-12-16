"use client";

import Link from "next/link";
import { AlertTriangle, Lock } from "lucide-react";
import { useSession } from "@/components/session-gate";

/** Aviso de vencimento/restrição calculado pelo servidor; a interface só exibe. */
export function LicencaAviso() {
  const session = useSession();
  const licenca = session?.licenca;
  if (!licenca?.mensagem) return null;
  const Icone = licenca.restrita ? Lock : AlertTriangle;
  return (
    <div
      role={licenca.restrita ? "alert" : "status"}
      data-estado-licenca={licenca.estado}
      className={
        licenca.restrita
          ? "border-b border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-900 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-100"
          : "border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-100"
      }
    >
      <div className="mx-auto flex max-w-7xl items-start gap-2">
        <Icone className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <p>
          {licenca.mensagem}
          {session?.cargo === "ADMINISTRADOR" ? (
            <>
              {" "}
              <Link href="/assinatura" className="font-medium underline underline-offset-2">
                Ver assinatura
              </Link>
            </>
          ) : null}
        </p>
      </div>
    </div>
  );
}
