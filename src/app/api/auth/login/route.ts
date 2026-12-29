import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { coreDb } from "@/lib/db-core";
import { hashPassword, verifyPassword } from "@/lib/password";
import {
  COOKIE,
  createSessionJwt,
  SESSION_MAX_AGE_SEC,
  sessionCookieOptions,
} from "@/lib/auth-session";
import { assertOrigin } from "@/lib/tenant-route";
import { ipCliente } from "@/lib/ip-cliente";
import { vinculosDoLogin } from "@/lib/plataforma/login-loja";
import { LIMITES, registrarTentativa } from "@/lib/plataforma/limites";
import { AccessError, CARGOS, type Cargo } from "@/lib/tenant-context";

export const runtime = "nodejs";
const bodySchema = z.object({
  usuario: z.string().trim().min(1).max(254),
  senha: z.string().min(1).max(256),
});
const dummyHash = hashPassword(randomUUID());
export async function POST(req: Request) {
  try {
    assertOrigin(req);
    const body = bodySchema.parse(await req.json());
    const email = body.usuario.toLowerCase();
    const now = new Date();
    // Por conta (10 em 15 min) e por IP do cliente (50 em 15 min).
    const [regraConta, ...regrasIp] = LIMITES.loginLoja(email, ipCliente(req));
    const limite = await registrarTentativa([regraConta, ...regrasIp], now);
    if (limite.bloqueado)
      return NextResponse.json(
        { error: "Muitas tentativas. Aguarde alguns minutos e tente de novo." },
        {
          status: 429,
          headers: {
            "Retry-After": String(limite.retryAfterSec),
            "Cache-Control": "no-store",
          },
        },
      );
    const user = await coreDb.usuario.findUnique({
      where: { email },
      include: { empresas: { include: { empresa: true } } },
    });
    const acessos = vinculosDoLogin(email, user?.empresas ?? []).filter(
      (v) => v.ativo && v.empresa.status === "ATIVA",
    );
    const correct = await verifyPassword(
      body.senha,
      user?.senhaHash ?? (await dummyHash),
    );
    // Mais de um acesso ativo ainda não tem escolha de empresa. A resposta é a de
    // qualquer recusa, para não revelar os vínculos; o motivo fica só no servidor.
    if (correct && user && acessos.length > 1)
      console.warn("Login recusado: conta com mais de um acesso ativo", user.id);
    if (
      !correct ||
      !user ||
      user.status !== "ATIVO" ||
      acessos.length !== 1 ||
      !CARGOS.includes(acessos[0].cargo as Cargo)
    ) {
      return NextResponse.json(
        { error: "Usuário ou senha inválidos, ou acesso indisponível." },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      );
    }
    const company = acessos[0];
    const sessaoId = randomUUID();
    const token = await createSessionJwt({
      usuarioId: user.id,
      empresaId: company.empresaId,
      sessaoId,
    });
    await coreDb.$transaction([
      coreDb.loginThrottle.deleteMany({ where: { id: regraConta.chave } }),
      coreDb.sessaoUsuario.deleteMany({
        where: { usuarioId: user.id, expiraEm: { lt: now } },
      }),
      coreDb.sessaoUsuario.create({
        data: {
          id: sessaoId,
          usuarioId: user.id,
          empresaId: company.empresaId,
          expiraEm: new Date(now.getTime() + SESSION_MAX_AGE_SEC * 1000),
        },
      }),
    ]);
    const response = NextResponse.json(
      { ok: true },
      { headers: { "Cache-Control": "private, no-store" } },
    );
    response.cookies.set(
      COOKIE,
      token,
      sessionCookieOptions(SESSION_MAX_AGE_SEC),
    );
    return response;
  } catch (error) {
    const status =
      error instanceof AccessError
        ? error.status
        : error instanceof z.ZodError
          ? 400
          : 500;
    return NextResponse.json(
      {
        error:
          error instanceof AccessError
            ? error.message
            : status === 400
              ? "Preencha usuário e senha."
              : "Não foi possível entrar. Confira a configuração do servidor.",
      },
      { status },
    );
  }
}
