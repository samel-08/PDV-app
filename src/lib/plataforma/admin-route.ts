/**
 * Wrapper obrigatório das rotas /api/admin. Separado do tenantRoute: o painel da
 * plataforma não opera dados de loja e a loja nunca chega às rotas da plataforma.
 */
import { NextResponse } from "next/server";
import { coreDb } from "@/lib/db-core";
import { assertOrigin } from "@/lib/tenant-route";
import { AccessError } from "@/lib/tenant-context";
import { ADMIN_COOKIE, readAdminJwt } from "@/lib/plataforma/admin-sessao";
import type { Ator } from "@/lib/plataforma/auditoria";
import { ipCliente } from "@/lib/ip-cliente";
import { segundoFatorObrigatorio } from "@/lib/plataforma/segundo-fator";

export type AdminContext = Ator & {
  usuarioId: string;
  papel: "SUPER_ADMIN";
  sessaoId: string;
  nome: string;
  email: string;
  segundoFatorAtivo: boolean;
};

export function origemCliente(req: Request) {
  return {
    // Endereço visto pelo proxy confiável (PDV_PROXIES_CONFIAVEIS), não o informado pelo cliente.
    ip: ipCliente(req),
    userAgent: req.headers.get("user-agent"),
  };
}

export function lerCookie(req: Request, nome: string) {
  return req.headers
    .get("cookie")
    ?.split(";")
    .map((p) => p.trim())
    .find((p) => p.startsWith(nome + "="))
    ?.slice(nome.length + 1);
}

export async function authenticateAdmin(req: Request): Promise<AdminContext> {
  const claims = await readAdminJwt(lerCookie(req, ADMIN_COOKIE));
  if (!claims) throw new AccessError("Entre no painel da plataforma.", 401);
  const sessao = await coreDb.sessaoAdmin.findUnique({
    where: { id: claims.sessaoId },
    include: { usuario: { include: { segundoFator: { select: { ativadoEm: true } } } } },
  });
  if (
    !sessao ||
    sessao.revogadaEm ||
    sessao.expiraEm <= new Date() ||
    sessao.usuarioId !== claims.usuarioId
  )
    throw new AccessError("Sessão do painel encerrada.", 401);
  // Papel e status são relidos do banco: rebaixar ou bloquear vale na próxima requisição.
  if (
    sessao.usuario.status !== "ATIVO" ||
    sessao.usuario.roleGlobal !== "SUPER_ADMIN"
  )
    throw new AccessError("Acesso restrito à administração da plataforma.");
  return {
    usuarioId: sessao.usuarioId,
    papel: "SUPER_ADMIN",
    sessaoId: sessao.id,
    nome: sessao.usuario.nome,
    email: sessao.usuario.email,
    segundoFatorAtivo: Boolean(sessao.usuario.segundoFator?.ativadoEm),
    ...origemCliente(req),
  };
}

/** Rotas que funcionam antes de ativar a verificação em duas etapas obrigatória. */
const LIVRES_SEM_SEGUNDO_FATOR = new Set(["/api/admin/auth/me", "/api/admin/auth/logout"]);
function assertSegundoFator(req: Request, admin: AdminContext) {
  if (admin.segundoFatorAtivo || !segundoFatorObrigatorio()) return;
  const caminho = new URL(req.url).pathname;
  if (LIVRES_SEM_SEGUNDO_FATOR.has(caminho) || caminho.startsWith("/api/admin/seguranca/")) return;
  throw new AccessError(
    "Ative a verificação em duas etapas para usar o painel da plataforma.",
    403,
    "SEGUNDO_FATOR_PENDENTE",
  );
}

export function respostaErro(error: unknown) {
  const code =
    typeof error === "object" && error && "code" in error
      ? String(error.code)
      : "";
  const status =
    error instanceof AccessError
      ? error.status
      : error instanceof Error &&
          ["ZodError", "SyntaxError", "RangeError"].includes(error.name)
        ? 400
        : code === "P2025"
          ? 404
          : code === "P2002"
            ? 409
            : ["P2034", "P1008", "P2028"].includes(code)
              ? 409
              : 500;
  if (status === 500)
    console.error(
      "Falha na rota da plataforma",
      error instanceof Error ? error.name : "Erro",
    );
  return NextResponse.json(
    {
      ...(error instanceof AccessError && error.codigo ? { codigo: error.codigo } : {}),
      error:
        error instanceof AccessError || error instanceof RangeError
          ? error.message
          : status === 409
            ? code === "P2002"
              ? "Já existe um registro com esses dados (login, CNPJ ou nome)."
              : "A operação conflitou com outra alteração. Tente novamente."
            : status === 404
              ? "Registro não encontrado."
              : status === 400
                ? "Dados inválidos para esta operação."
                : "Não foi possível concluir a operação.",
    },
    { status, headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function adminRoute(
  req: Request,
  action: (admin: AdminContext) => Promise<Response>,
): Promise<Response> {
  try {
    assertOrigin(req);
    const admin = await authenticateAdmin(req);
    assertSegundoFator(req, admin);
    const response = await action(admin);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    return respostaErro(error);
  }
}
