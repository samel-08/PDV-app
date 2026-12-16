import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { verifySessionJwt } from "@/lib/auth-session";
import { ADMIN_COOKIE, readAdminJwt } from "@/lib/plataforma/admin-sessao";
import { CABECALHO_CSP, modoCsp, novoNonce, politicaCsp } from "@/lib/csp";

const ROTAS_PUBLICAS_SENHA = new Set([
  "/api/auth/senha/solicitar",
  "/api/auth/senha/validar",
  "/api/auth/senha/redefinir",
]);
const PAGINAS_PUBLICAS = new Set(["/login", "/esqueci-senha", "/redefinir-senha"]);

/**
 * Toda resposta que passa por aqui leva a Content-Security-Policy (src/lib/csp.ts).
 * O nonce também segue na requisição: em x-nonce (layout raiz) e no próprio
 * cabeçalho da política, de onde o Next o lê para marcar os scripts dele.
 */
export async function middleware(req: NextRequest) {
  const headers = new Headers(req.headers);
  // Valores enviados pelo cliente nunca valem como nonce.
  for (const nome of ["x-nonce", "content-security-policy", "content-security-policy-report-only"])
    headers.delete(nome);
  const seguir = () => NextResponse.next({ request: { headers } });
  const modo = modoCsp();
  if (modo === "desligada") return controlarAcesso(req, seguir);
  const nonce = novoNonce();
  const politica = politicaCsp(nonce);
  headers.set("x-nonce", nonce);
  headers.set(CABECALHO_CSP[modo], politica);
  const resposta = await controlarAcesso(req, seguir);
  resposta.headers.set(CABECALHO_CSP[modo], politica);
  return resposta;
}

async function controlarAcesso(req: NextRequest, seguir: () => NextResponse) {
  const { pathname } = req.nextUrl;

  if (
    pathname.startsWith("/_next") ||
    pathname === "/favicon.ico" ||
    pathname.match(/\.(ico|png|jpg|jpeg|svg|webp|gif)$/i)
  ) {
    return seguir();
  }

  if (pathname.startsWith("/api/auth/logout")) {
    return seguir();
  }

  if (pathname.startsWith("/api/auth/login")) {
    return seguir();
  }

  // Recuperação de senha: pública; as rotas conferem origem, limites e o token.
  if (ROTAS_PUBLICAS_SENHA.has(pathname)) {
    return seguir();
  }

  // Health checks do orquestrador/proxy: sem sessão e sem dados sensíveis.
  if (pathname === "/api/health" || pathname === "/api/health/ready") {
    return seguir();
  }

  // Webhooks de cobrança: sem cookie; a rota valida a assinatura do provedor.
  if (pathname.startsWith("/api/webhooks/")) {
    return seguir();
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
      return seguir();
    const admin = await readAdminJwt(req.cookies.get(ADMIN_COOKIE)?.value);
    if (admin) return seguir();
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
    return seguir();
  }

  if (PAGINAS_PUBLICAS.has(pathname)) return seguir();

  if (!ok) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("from", pathname);
    return NextResponse.redirect(url);
  }

  return seguir();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
