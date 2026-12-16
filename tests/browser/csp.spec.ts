import { test, expect, type Page } from "@playwright/test";
const origin = "http://127.0.0.1:3137";
const password = "Somente-teste-123!A";

/**
 * Registra violações de CSP pelo evento do navegador e pelo console. Os
 * scripts de teste entram pelo protocolo do navegador e não dependem da CSP.
 */
async function vigiar(page: Page) {
  const violacoes: string[] = [];
  const erros: string[] = [];
  await page.exposeBinding("__violacaoCsp", (_origem, texto: string) => void violacoes.push(texto));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      (window as unknown as { __violacaoCsp: (t: string) => void }).__violacaoCsp(
        `${e.violatedDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber}`,
      );
    });
  });
  page.on("console", (mensagem) => {
    if (/Content Security Policy|Refused to/i.test(mensagem.text())) violacoes.push(mensagem.text());
  });
  page.on("pageerror", (erro) => void erros.push(erro.message));
  return { violacoes, erros };
}

function nonceDe(politica: string | undefined) {
  return politica?.match(/'nonce-([A-Za-z0-9+/=]+)'/)?.[1];
}

test("CSP: política estrita com nonce novo a cada resposta, aplicado a todos os scripts", async ({ request }) => {
  const primeira = await request.get("/login", { headers: { "x-nonce": "valor-do-cliente" } });
  const segunda = await request.get("/login");
  const politica = primeira.headers()["content-security-policy"];
  expect(politica).toBeTruthy();
  for (const diretiva of [
    "default-src 'self'",
    "'strict-dynamic'",
    "style-src 'self' 'unsafe-inline'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ])
    expect(politica).toContain(diretiva);
  expect(politica).not.toContain("unsafe-eval");
  const nonce = nonceDe(politica);
  expect(nonce).toMatch(/^[A-Za-z0-9+/]{24}$/);
  expect(nonceDe(segunda.headers()["content-security-policy"])).not.toBe(nonce);
  // Todo <script> da página leva o nonce desta resposta; o valor enviado pelo cliente é ignorado.
  const html = await primeira.text();
  const scripts = html.match(/<script\b[^>]*>/g) ?? [];
  expect(scripts.length).toBeGreaterThan(3);
  for (const script of scripts) expect(script).toContain(`nonce="${nonce}"`);
  expect(html).not.toContain("valor-do-cliente");
  // APIs e redirecionamentos também levam a política.
  expect((await request.get("/api/produtos")).headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
});

test("CSP: telas da loja, públicas e do painel funcionam sem nenhuma violação", async ({ browser }) => {
  const contexto = await browser.newContext({ baseURL: origin });
  try {
    const page = await contexto.newPage();
    const { violacoes, erros } = await vigiar(page);
    for (const publica of ["/esqueci-senha", "/redefinir-senha", "/admin/login"]) {
      await page.goto(publica);
      await page.waitForLoadState("networkidle");
    }
    // Login pela interface: só funciona se os scripts do Next rodarem (hidratação).
    await page.goto("/login");
    // O script do tema (com nonce) roda antes da hidratação e marca o <html>.
    await expect(page.locator("html")).toHaveClass(/\b(light|dark)\b/);
    await page.getByLabel("Usuário ou e-mail").fill("admin.a@example.invalid");
    await page.getByLabel("Senha").fill(password);
    await page.getByRole("button", { name: "Entrar", exact: true }).click();
    await expect(page).not.toHaveURL(/\/login/);
    for (const caminho of [
      "/",
      "/pdv",
      "/produtos",
      "/estoque",
      "/caixa",
      "/caixa/relatorios",
      "/historico",
      "/funcionarios",
      "/assinatura",
      "/configuracoes",
      "/configuracoes/balanca",
      "/importar-tabela",
    ]) {
      await page.goto(caminho);
      await page.waitForLoadState("networkidle");
      // O topo do AppShell só aparece depois da hidratação e da consulta da sessão.
      await expect(page.getByRole("button", { name: "Sair", exact: true })).toBeVisible();
    }
    // Troca de tema no cliente continua funcionando.
    const antes = await page.locator("html").getAttribute("class");
    await page.getByRole("button", { name: /tema/i }).first().click();
    await expect(page.locator("html")).not.toHaveAttribute("class", antes ?? "");

    // Painel da plataforma (a tela de segurança abre mesmo antes da verificação em duas etapas).
    const entrada = await contexto.request.post("/api/admin/auth/login", {
      headers: { Origin: origin },
      data: { email: "plataforma@example.invalid", senha: password },
    });
    expect(entrada.status()).toBe(200);
    if (!(await entrada.json()).segundoFator) {
      await page.goto("/admin/seguranca");
      await expect(page.getByRole("heading", { name: "Segurança da conta" })).toBeVisible();
      await page.waitForLoadState("networkidle");
    }
    expect(violacoes).toEqual([]);
    expect(erros).toEqual([]);
  } finally {
    await contexto.close();
  }
});

test("CSP: script e manipulador injetados no HTML não executam; os do Next, sim", async ({ page }) => {
  const { violacoes } = await vigiar(page);
  await page.route(`${origin}/login`, async (route) => {
    const resposta = await route.fetch();
    const html = (await resposta.text()).replace(
      "</body>",
      '<script>window.__injetado = true</script><img src="/inexistente.png" onerror="window.__injetado2 = true"></body>',
    );
    await route.fulfill({ response: resposta, body: html });
  });
  await page.goto("/login");
  await expect(page.locator("html")).toHaveClass(/\b(light|dark)\b/);
  await page.getByLabel("Usuário ou e-mail").fill("ninguem@example.invalid");
  await page.getByLabel("Senha").fill("senha-errada-123");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByText("Usuário ou senha inválidos, ou acesso indisponível.")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __injetado?: boolean }).__injetado)).toBeUndefined();
  expect(await page.evaluate(() => (window as unknown as { __injetado2?: boolean }).__injetado2)).toBeUndefined();
  expect(violacoes.length).toBeGreaterThanOrEqual(2);
});
