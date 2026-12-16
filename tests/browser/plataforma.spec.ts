import { test, expect } from "@playwright/test";
const origin = "http://127.0.0.1:3137";
const password = "Somente-teste-123!A";

test("painel da plataforma: separado das lojas e licença aplicada no servidor", async ({ browser }) => {
  const loja = await browser.newContext({ baseURL: origin });
  const painel = await browser.newContext({ baseURL: origin });
  try {
    // Administrador de loja não abre o painel nem suas APIs.
    expect(
      (await loja.request.post("/api/auth/login", { headers: { Origin: origin }, data: { usuario: "admin.a@example.invalid", senha: password } })).status(),
    ).toBe(200);
    expect((await loja.request.get("/api/admin/empresas")).status()).toBe(401);
    expect(
      (await loja.request.post("/api/admin/auth/login", { headers: { Origin: origin }, data: { email: "admin.a@example.invalid", senha: password } })).status(),
    ).toBe(401);
    const pagina = await loja.newPage();
    await pagina.goto("/admin");
    await expect(pagina).toHaveURL(/\/admin\/login$/);

    // Super admin entra pelo formulário e vê as empresas.
    const admin = await painel.newPage();
    await admin.goto("/admin/login");
    await admin.getByLabel("Login").fill("plataforma@example.invalid");
    await admin.getByLabel("Senha").fill(password);
    await admin.getByRole("button", { name: "Entrar no painel" }).click();
    await expect(admin.getByRole("heading", { name: "Empresas" })).toBeVisible();
    await expect(admin.getByText("Empresa fictícia A")).toBeVisible();
    // Sessão do painel não vale na operação das lojas.
    expect((await painel.request.get("/api/produtos")).status()).toBe(401);

    await admin.getByLabel("Nome", { exact: true }).last().fill("Plano de teste");
    await admin.getByRole("button", { name: "Criar plano" }).click();
    await expect(admin.getByText("Plano de teste")).toBeVisible();
    await admin.goto("/admin/empresas/test_empresa_a");
    await admin.getByRole("combobox").first().selectOption({ label: "Plano de teste (30 dias)" });
    await admin.getByRole("button", { name: "Atribuir plano e iniciar" }).click();
    await expect(admin.locator("[data-estado]").first()).toHaveAttribute("data-estado", "ATIVA");

    await admin.getByLabel(/Motivo/).fill("Teste automatizado");
    await admin.getByRole("button", { name: "Suspender" }).click();
    await expect(admin.locator("[data-estado]").first()).toHaveAttribute("data-estado", "SUSPENSA");
    await expect(admin.getByText("LICENCA_SUSPENSA")).toBeVisible();

    // A loja vê o aviso, consulta, mas não grava.
    await pagina.goto("/historico");
    await expect(pagina.locator('[data-estado-licenca="SUSPENSA"]')).toContainText("Assinatura suspensa");
    const bloqueio = await loja.request.post("/api/categorias", { headers: { Origin: origin }, data: { nome: "Durante suspensão" } });
    expect(bloqueio.status()).toBe(402);
    expect((await bloqueio.json()).codigo).toBe("LICENCA_RESTRITA");
    expect((await loja.request.get("/api/vendas/exportar")).status()).toBe(200);
    // O administrador da loja chega à assinatura pelo aviso; sem provedor habilitado não há pagamento online.
    await pagina.getByRole("link", { name: "Ver assinatura" }).click();
    await expect(pagina.getByRole("heading", { name: "Assinatura" })).toBeVisible();
    await expect(pagina.getByText("Pagamento online indisponível", { exact: false })).toBeVisible();
    await expect(pagina.getByRole("button", { name: /Pagar com/ })).toHaveCount(0);

    await admin.getByRole("button", { name: "Reativar" }).click();
    await expect(admin.locator("[data-estado]").first()).toHaveAttribute("data-estado", "ATIVA");
    expect(
      (await loja.request.post("/api/categorias", { headers: { Origin: origin }, data: { nome: "Depois da reativação" } })).status(),
    ).toBe(201);
  } finally {
    await loja.close();
    await painel.close();
  }
});
