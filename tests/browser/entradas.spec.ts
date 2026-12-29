import { test, expect, type Page } from "@playwright/test";
import * as XLSX from "xlsx";

const origin = "http://127.0.0.1:3137";
const headers = { Origin: origin };

/** Entra como administrador da loja A, com caixa aberto e um produto só deste teste. */
async function preparar(page: Page, codigo: string, precoVenda: number, estoqueAtual: number) {
  const api = page.context().request;
  const dados = { usuario: "admin.a@example.invalid", senha: "Somente-teste-123!A" };
  expect((await api.post("/api/auth/login", { headers, data: dados })).status()).toBe(200);
  if (!(await (await api.get("/api/caixa/sessao")).json()).aberto)
    expect((await api.post("/api/caixa/abrir", { headers, data: { valorInicial: 0 } })).status()).toBe(201);
  const criado = await api.post("/api/produtos", {
    headers,
    data: { nome: `Item ${codigo}`, codigo, precoCusto: 1, precoVenda, estoqueAtual, unidadeMedida: "KG" },
  });
  expect(criado.status()).toBe(201);
  const { id } = await criado.json();
  const saldo = async () =>
    (await (await api.get(`/api/produtos?q=${codigo}`)).json()).data.find((p: { id: string }) => p.id === id).estoqueAtual;
  const vender = async (quantidade: number) => {
    const r = await api.post("/api/vendas", {
      headers: { ...headers, "Idempotency-Key": crypto.randomUUID() },
      data: { itens: [{ produtoId: id, quantidade }], pagamentos: [{ formaPagamento: "PIX", valor: Math.round(quantidade * precoVenda * 100) / 100 }] },
    });
    expect(r.status()).toBe(201);
  };
  /** Exclusão só passa sem vendas; com vendas, o produto sai das buscas dos outros testes. */
  const limpar = async () => {
    if (!(await api.delete(`/api/produtos/${id}`, { headers })).ok())
      await api.patch(`/api/produtos/${id}`, { headers, data: { ativo: false } });
  };
  return { api, id, saldo, vender, limpar };
}

test("PDV: quantidade digitada tecla a tecla é a que vai para a venda", async ({ page }) => {
  const { saldo, limpar } = await preparar(page, "QTDTECLA", 10, 100);
  try {
    await page.goto("/pdv");
    await page.locator("#pdv-busca-produto").fill("Item QTDTECLA");
    await page.getByRole("button", { name: /Item QTDTECLA/ }).first().click();
    const campo = page.getByLabel("Quantidade", { exact: true });
    const linha = page.getByRole("row", { name: /Item QTDTECLA/ });
    const digitar = async (texto: string) => {
      // Foco direto: o aviso da tentativa anterior pode estar sobre o campo.
      await campo.focus();
      await campo.press("ControlOrMeta+a");
      await campo.pressSequentially(texto);
    };
    for (const [texto, total, padronizado] of [
      ["1,5", "15,00", "1,5"],
      ["1.5", "15,00", "1,5"],
      ["0,500", "5,00", "0,5"],
      ["0.500", "5,00", "0,5"],
      ["0,05", "0,50", "0,05"],
      ["3", "30,00", "3"],
      ["12", "120,00", "12"],
    ]) {
      await digitar(texto);
      await expect(campo).toHaveValue(texto);
      await expect(linha.getByRole("cell").nth(3)).toHaveText(new RegExp(`R\\$\\s${total}$`));
      await campo.blur();
      await expect(campo).toHaveValue(padronizado);
    }

    // Ambígua ou inválida: explica, não mostra total e não deixa fechar a venda.
    for (const [texto, mensagem] of [
      ["1.500", '"1.500" pode ser 1,5 ou 1500'],
      ["abc", "Informe uma quantidade válida"],
      ["0", "maior que zero"],
      ["1,2345", "três casas decimais"],
    ]) {
      await digitar(texto);
      await campo.blur();
      await expect(linha.getByRole("alert")).toContainText(mensagem);
      await expect(campo).toHaveAttribute("aria-invalid", "true");
      await expect(linha.getByRole("cell").nth(3)).toHaveText("—");
      await expect(page.getByText("Total da venda", { exact: true }).locator("xpath=following-sibling::span")).toHaveText("—");
      await page.keyboard.press("F6");
      await expect(page.getByRole("button", { name: /Confirmar/ })).toHaveCount(0);
      await expect(campo).toBeFocused();
    }

    // Somar o mesmo produto não apaga o erro nem troca a quantidade em silêncio.
    await digitar("1.500");
    await expect(linha.getByRole("button", { name: "Aumentar quantidade" })).toBeDisabled();
    await expect(linha.getByRole("button", { name: "Diminuir quantidade" })).toBeDisabled();
    await page.locator("#pdv-busca-produto").fill("Item QTDTECLA");
    await page.getByRole("button", { name: /Item QTDTECLA/ }).first().click();
    await expect(page.getByText(/não foi somado\. Corrija a quantidade/)).toBeVisible();
    await expect(campo).toHaveValue("1.500");
    await expect(linha.getByRole("cell").nth(3)).toHaveText("—");

    await digitar("1,5");
    await page.getByRole("button", { name: /Finalizar venda/ }).click();
    await page.getByPlaceholder("Valor", { exact: true }).fill("15,00");
    await page.getByRole("button", { name: "Adicionar", exact: true }).click();
    const salva = page.waitForResponse((r) => r.url().endsWith("/api/vendas") && r.request().method() === "POST");
    await page.getByRole("button", { name: /Confirmar/ }).click();
    const venda = await (await salva).json();
    expect([venda.total, venda.itens[0].quantidade]).toEqual([15, 1.5]);
    expect(await saldo()).toBe(98.5);
  } finally {
    await limpar();
  }
});

test("Produtos: cadastro e ajuste abertos antes de uma venda não apagam a baixa", async ({ page }) => {
  const { saldo, vender, limpar } = await preparar(page, "SALDOANTIGO", 2, 10);
  try {
    await page.goto("/produtos");
    await page.getByPlaceholder("Nome, código ou categoria...").fill("SALDOANTIGO");
    const linha = page.getByRole("row", { name: /Item SALDOANTIGO/ });
    const estoque = page.getByText("Estoque atual", { exact: true }).locator("xpath=following-sibling::input");

    await linha.getByRole("button", { name: "Editar" }).click();
    await page.getByRole("button", { name: "Estoque", exact: true }).click();
    await expect(estoque).toHaveValue("10");
    await vender(2.5);
    await estoque.fill("12");
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page.getByText(/era 10 e agora é 7,5\. Nada foi salvo/)).toBeVisible();
    expect(await saldo()).toBe(7.5);
    // O campo passa a mostrar o saldo atual; salvar de novo, sem mexer nele, não o altera.
    await expect(estoque).toHaveValue("7,5");
    await vender(0.5);
    await page.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(page.getByText("Produto atualizado.")).toBeVisible();
    expect(await saldo()).toBe(7);

    await expect(linha).toContainText("7");
    await linha.getByRole("button", { name: "Ajustar estoque" }).click();
    await vender(1);
    await page.getByRole("combobox").filter({ hasText: "Ajuste (definir valor absoluto)" }).selectOption("AJUSTE");
    const campos = page.getByRole("dialog").getByRole("textbox");
    await campos.nth(0).fill("0.500");
    await campos.nth(1).fill("Contagem");
    await page.getByRole("button", { name: "Confirmar ajuste" }).click();
    await expect(page.getByText(/era 7 e agora é 6\. Nada foi salvo/)).toBeVisible();
    expect(await saldo()).toBe(6);
    await campos.nth(0).fill("0.500");
    await page.getByRole("button", { name: "Confirmar ajuste" }).click();
    await expect(page.getByText("Estoque ajustado.")).toBeVisible();
    expect(await saldo()).toBe(0.5);
  } finally {
    await limpar();
  }
});

test("Importar tabela: Excel com separador de milhar chega com o preço certo", async ({ page }) => {
  const { api, limpar } = await preparar(page, "IMPORTAXLS", 1, 0);
  const folha = XLSX.utils.aoa_to_sheet([
    ["Codigo", "Nome", "Custo", "Venda", "Estoque"],
    ["NAVXLS1", "Freezer navegador", 900, 1234.56, 2],
    ["NAVXLS2", "Ambíguo navegador", "1", "1.234", "1"],
  ]);
  folha.D2.z = "#,##0.00";
  const livro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(livro, folha, "Produtos");
  try {
    await page.goto("/importar-tabela");
    await page.locator('input[type="file"][accept=".csv,.xlsx,.xls"]').setInputFiles({
      name: "tabela.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: XLSX.write(livro, { type: "buffer", bookType: "xlsx" }) as Buffer,
    });
    await page.getByRole("button", { name: "Carregar e analisar" }).click();
    await expect(page.getByRole("cell", { name: "1234,56", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Mapear colunas" }).click();
    await page.getByRole("button", { name: "Continuar" }).click();
    await page.getByLabel("Atualizar com os dados da tabela").check();
    await expect(page.getByText(/O estoque da tabela substitui o saldo atual/)).toBeVisible();
    await page.getByRole("button", { name: "Importar agora" }).click();
    await expect(page.getByText(/"Ambíguo navegador" não foi importado.*pode ser 1,234 ou 1234/)).toBeVisible();
    const { data } = await (await api.get("/api/produtos?q=NAVXLS")).json();
    expect(data.map((p: { codigo: string; precoVenda: number }) => [p.codigo, p.precoVenda])).toEqual([["NAVXLS1", 1234.56]]);
    for (const p of data) await api.delete(`/api/produtos/${p.id}`, { headers });
  } finally {
    await limpar();
  }
});
