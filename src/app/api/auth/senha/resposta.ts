/** Respostas das rotas públicas de senha: sem detalhes internos, nunca em cache. */
import { NextResponse } from "next/server";
import { AccessError } from "@/lib/tenant-context";

export const SEM_CACHE = { "Cache-Control": "no-store" } as const;

export function muitasTentativas(retryAfterSec: number) {
  return NextResponse.json(
    { error: "Muitas tentativas. Aguarde alguns minutos e tente de novo." },
    { status: 429, headers: { ...SEM_CACHE, "Retry-After": String(retryAfterSec) } },
  );
}

export function respostaDeErro(error: unknown) {
  const invalido = error instanceof Error && error.name === "ZodError";
  const status = error instanceof AccessError ? error.status : invalido ? 400 : 500;
  if (status === 500)
    console.error("Falha na rota de senha", error instanceof Error ? error.name : "Erro");
  return NextResponse.json(
    {
      ...(error instanceof AccessError && error.codigo ? { codigo: error.codigo } : {}),
      error:
        error instanceof AccessError
          ? error.message
          : invalido
            ? "Dados inválidos."
            : "Não foi possível concluir agora. Tente novamente em instantes.",
    },
    { status, headers: SEM_CACHE },
  );
}
