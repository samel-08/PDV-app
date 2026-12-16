/**
 * Token do painel da plataforma. Sem Prisma: também usado pelo middleware (edge).
 * Audiência própria: um token operacional nunca vale aqui, nem o contrário.
 */
import { SignJWT, jwtVerify } from "jose";

export const ADMIN_COOKIE = "pdv_admin_session";
export const ADMIN_SESSION_MAX_AGE_SEC = 60 * 60 * 4;
const AUDIENCIA = "pdv-plataforma";
const VERSAO = "admin-1";

function segredo() {
  const secret = process.env.PDV_SESSION_SECRET;
  if (!secret || secret.length < 32)
    throw new Error("Configure PDV_SESSION_SECRET com pelo menos 32 caracteres.");
  return new TextEncoder().encode(secret);
}

export function adminCookieOptions(maxAge?: number) {
  const value = process.env.PDV_COOKIE_SECURE?.trim().toLowerCase();
  return {
    httpOnly: true as const,
    secure: value
      ? ["true", "1", "yes"].includes(value)
      : !!process.env.APP_ORIGIN?.startsWith("https://"),
    sameSite: "strict" as const,
    path: "/",
    ...(maxAge === undefined ? {} : { maxAge }),
  };
}

export async function createAdminJwt(claims: {
  usuarioId: string;
  sessaoId: string;
}) {
  return new SignJWT({ v: VERSAO })
    .setSubject(claims.usuarioId)
    .setJti(claims.sessaoId)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("pdv-comercio")
    .setAudience(AUDIENCIA)
    .setIssuedAt()
    .setExpirationTime(`${ADMIN_SESSION_MAX_AGE_SEC}s`)
    .sign(segredo());
}

export async function readAdminJwt(token: string | undefined) {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, segredo(), {
      algorithms: ["HS256"],
      issuer: "pdv-comercio",
      audience: AUDIENCIA,
    });
    if (payload.v !== VERSAO || !payload.sub || !payload.jti) return null;
    return { usuarioId: payload.sub, sessaoId: payload.jti };
  } catch {
    return null;
  }
}

/**
 * Etapa intermediária do login com verificação em duas etapas: senha correta,
 * código ainda não informado. Vale 5 minutos, só para a rota do segundo fator,
 * e não abre o painel (audiência própria).
 */
export const ADMIN_2FA_COOKIE = "pdv_admin_2fa";
export const ADMIN_2FA_MAX_AGE_SEC = 5 * 60;
const AUDIENCIA_2FA = "pdv-plataforma-2fa";

export async function createAdmin2faJwt(usuarioId: string) {
  return new SignJWT({ v: VERSAO })
    .setSubject(usuarioId)
    .setJti(crypto.randomUUID())
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("pdv-comercio")
    .setAudience(AUDIENCIA_2FA)
    .setIssuedAt()
    .setExpirationTime(`${ADMIN_2FA_MAX_AGE_SEC}s`)
    .sign(segredo());
}

export async function readAdmin2faJwt(token: string | undefined) {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, segredo(), {
      algorithms: ["HS256"],
      issuer: "pdv-comercio",
      audience: AUDIENCIA_2FA,
    });
    if (payload.v !== VERSAO || !payload.sub) return null;
    return { usuarioId: payload.sub };
  } catch {
    return null;
  }
}
