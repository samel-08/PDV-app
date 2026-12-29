import { test, expect, type Browser } from "@playwright/test";
import { codigoTotp, passoDe } from "../../src/lib/plataforma/totp";
const origin = "http://127.0.0.1:3137";
const password = "Somente-teste-123!A";

function deBase32(texto: string) {
  const alfabeto = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let valor = 0;
  const bytes: number[] = [];
  for (const letra of texto) {
    valor = (valor << 5) | alfabeto.indexOf(letra);
    bits += 5;
    if (bits >= 8) {
      bytes.push((valor >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** Login do painel numa sessão nova até a segunda etapa. */
async function loginAteSegundaEtapa(browser: Browser) {
  const contexto = await browser.newContext({ baseURL: origin });
  const pagina = await contexto.newPage();
  await pagina.goto("/admin/login");
  await pagina.getByLabel("Login").fill("plataforma@example.invalid");
  await pagina.getByLabel("Senha").fill(password);
  await pagina.getByRole("button", { name: "Entrar no painel" }).click();
  await expect(pagina.getByLabel("Código do aplicativo autenticador")).toBeVisible();
  // A senha sozinha não abre o painel.
  expect((await contexto.request.get("/api/admin/empresas")).status()).toBe(401);
  return { contexto, pagina };
}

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

    // Super admin entra pelo formulário; em produção a verificação em duas etapas é obrigatória.
    const admin = await painel.newPage();
    await admin.goto("/admin/login");
    await admin.getByLabel("Login").fill("plataforma@example.invalid");
    await admin.getByLabel("Senha").fill(password);
    await admin.getByRole("button", { name: "Entrar no painel" }).click();
    await expect(admin).toHaveURL(/\/admin\/seguranca$/);
    await expect(admin.getByText("obrigatória nesta instalação", { exact: false })).toBeVisible();
    // As APIs recusam (403) enquanto não ativar; a tela não fica carregando.
    const pendente = await painel.request.get("/api/admin/empresas");
    expect(pendente.status()).toBe(403);
    expect((await pendente.json()).codigo).toBe("SEGUNDO_FATOR_PENDENTE");
    await admin.getByRole("button", { name: "Configurar aplicativo autenticador" }).click();
    await expect(admin.getByRole("img", { name: "QR Code do autenticador" })).toBeVisible();
    const segredo = deBase32(((await admin.getByLabel("Chave do autenticador").textContent()) ?? "").replace(/\s/g, ""));
    await admin.getByLabel("Código do aplicativo").fill(codigoTotp(segredo, passoDe(Date.now())));
    await admin.getByRole("button", { name: "Ativar", exact: true }).click();
    const listaRecuperacao = admin.getByRole("list", { name: "Códigos de recuperação" }).getByRole("listitem");
    await expect(listaRecuperacao).toHaveCount(10);
    const recuperacao = (await listaRecuperacao.allTextContents()).map((c) => c.trim());
    expect(recuperacao.every((c) => /^[0-9A-Z]{5}-[0-9A-Z]{5}$/.test(c))).toBe(true);
    await expect(admin.getByRole("button", { name: "Concluir" })).toBeDisabled();
    await admin.getByLabel("Guardei os códigos em local seguro").check();
    await admin.getByRole("button", { name: "Concluir" }).click();
    await expect(admin.getByText("Códigos de recuperação restantes", { exact: false })).toBeVisible();
    await admin.goto("/admin");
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

    // Novo acesso pede o código do aplicativo (o da ativação não vale de novo; o do passo seguinte, sim).
    const porCodigo = await loginAteSegundaEtapa(browser);
    try {
      await porCodigo.pagina.getByLabel("Código do aplicativo autenticador").fill(codigoTotp(segredo, passoDe(Date.now()) + 1));
      await porCodigo.pagina.getByRole("button", { name: "Confirmar código" }).click();
      await expect(porCodigo.pagina.getByRole("heading", { name: "Empresas" })).toBeVisible();
    } finally {
      await porCodigo.contexto.close();
    }
    // Sem o aparelho: um código de recuperação entra uma vez e leva à tela de segurança.
    const porRecuperacao = await loginAteSegundaEtapa(browser);
    try {
      const { pagina: p } = porRecuperacao;
      await p.getByRole("button", { name: /Perdi o aparelho/ }).click();
      await p.getByLabel("Código de recuperação").fill(recuperacao[0]);
      await p.getByRole("button", { name: "Confirmar código" }).click();
      await expect(p).toHaveURL(/\/admin\/seguranca\?recuperacao=1$/);
      await expect(p.getByText("Você entrou com um código de recuperação. Restam 9", { exact: false })).toBeVisible();
    } finally {
      await porRecuperacao.contexto.close();
    }
    const reuso = await loginAteSegundaEtapa(browser);
    try {
      await reuso.pagina.getByRole("button", { name: /Perdi o aparelho/ }).click();
      await reuso.pagina.getByLabel("Código de recuperação").fill(recuperacao[0]);
      await reuso.pagina.getByRole("button", { name: "Confirmar código" }).click();
      await expect(reuso.pagina.getByText("Código inválido ou já usado.")).toBeVisible();
    } finally {
      await reuso.contexto.close();
    }
  } finally {
    await loja.close();
    await painel.close();
  }
});
