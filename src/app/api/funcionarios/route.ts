import { NextResponse } from "next/server";
import { z } from "zod";
import { ADMINS, tenantRoute } from "@/lib/tenant-route";
import { CARGOS, criarFuncionario, listarFuncionarios } from "@/lib/plataforma/funcionarios";
import { contextoDaSessao, origemDosLinks } from "./contexto";

const novoSchema = z.object({
  nome: z.string().max(200),
  login: z.string().max(300),
  cargo: z.enum(CARGOS),
});

/** Funcionários da empresa da sessão. Só o administrador gerencia acessos. */
export async function GET(req: Request) {
  return tenantRoute(req, ADMINS, async () =>
    NextResponse.json({ funcionarios: await listarFuncionarios(contextoDaSessao(req)) }),
  );
}

/** Cadastra e devolve o convite de primeiro acesso (link de uso único, 72 horas). */
export async function POST(req: Request) {
  return tenantRoute(req, ADMINS, async () => {
    const entrada = novoSchema.parse(await req.json());
    return NextResponse.json(
      await criarFuncionario(contextoDaSessao(req), entrada, origemDosLinks(req)),
      { status: 201 },
    );
  });
}
export const runtime = "nodejs";
