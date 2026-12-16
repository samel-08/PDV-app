import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { verifySessionJwt } from "@/lib/auth-session";
import { ADMIN_COOKIE, readAdminJwt } from "@/lib/plataforma/admin-sessao";

const ROTAS_PUBLICAS_SENHA = new Set([
  "/api/auth/senha/solicitar",
  "/api/auth/senha/validar",
  "/api/auth/senha/redefinir",
]);
const PAGINAS_PUBLICAS = new Set(["/login", "/esqueci-senha", "/redefinir-senha"]);

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (
    pathname.startsWith("/_next") ||
    pathname === "/favicon.ico" ||
    pathname.match(/\.(ico|png|jpg|jpeg|svg|webp|gif)$/i)
  ) {
    return NextResponse.next();
  }

  if (pathname.startsWith("/api/auth/logout")) {
    return NextResponse.next();
  }

  if (pathname.startsWith("/api/auth/login")) {
    return NextResponse.next();
  }

  // Recuperação de senha: pública; as rotas conferem origem, limites e o token.
  if (ROTAS_PUBLICAS_SENHA.has(pathname)) {
    return NextResponse.next();
  }

  // Health checks do orquestrador/proxy: sem sessão e sem dados sensíveis.
  if (pathname === "/api/health" || pathname === "/api/health/ready") {
    return NextResponse.next();
  }

  // Webhooks de cobrança: sem cookie; a rota valida a assinatura do provedor.
  if (pathname.startsWith("/api/webhooks/")) {
    return NextResponse.next();
  }

  // Painel da plataforma: cookie próprio. A sessão operacional nunca abre esta área.
  const adminApi = pathname.startsWith("/api/admin/");
  if (adminApi || pathname === "/admin" || pathname.startsWith("/admin/")) {
    // Login e segunda etapa (o cookie de 5 minutos é conferido na própria rota).
    if (
      pathname === "/admin/login" ||
      pathname === "/api/admin/auth/login" ||
      pathname === "/api/admin/auth/segundo-fator"
    )
      return NextResponse.next();
    const admin = await readAdminJwt(req.cookies.get(ADMIN_COOKIE)?.value);
    if (admin) return NextResponse.next();
    if (adminApi)
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    const url = req.nextUrl.clone();
    url.pathname = "/admin/login";
    url.search = "";
    return NextResponse.redirect(url);
  }

  const token = req.cookies.get("pdv_session")?.value;
  const ok = await verifySessionJwt(token);

  if (pathname.startsWith("/api/")) {
    if (!ok) {
      return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
    }
    return NextResponse.next();
  }

  if (PAGINAS_PUBLICAS.has(pathname)) return NextResponse.next();

  if (!ok) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("from", pathname);
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
