/** Leitura de quantidades, preços e estoques digitados ou importados de planilhas. */
import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";
import { lerEstoqueDaCelula, lerPrecoDaCelula, reaisParaCentavos } from "../src/lib/dinheiro";
import {
  lerQuantidade,
  lerQuantidadeDeVenda,
  quantidadeParaCampo,
  separadorDecimal,
  type Separador,
} from "../src/lib/numero";
import { parseProdutosCsv, textoDoCsv } from "../src/lib/csv-produtos-import";
import { autoDetectMapping, normalizeRows, parseFileBuffer } from "../src/lib/importar-produtos-flexivel";

test("quantidade digitada: vírgula e ponto valem o mesmo, com até três casas", () => {
  for (const [texto, quantidade] of [
    ["1,5", 1.5], ["1.5", 1.5], ["0,500", 0.5], ["0.500", 0.5], ["0.5", 0.5], [",5", 0.5], [".5", 0.5],
    ["1", 1], ["12", 12], ["1500", 1_500], ["1,", 1], ["0,125", 0.125], ["0.125", 0.125], ["1,500", 1.5],
    ["12,345", 12.345], ["1,5000", 1.5], ["1.234,5", 1_234.5], ["1,234.5", 1_234.5], ["1.234.567", 1_234_567],
    [" 2,5 ", 2.5], ["-2,5", -2.5], ["1000000", 1_000_000],
  ] as const)
    assert.deepEqual(lerQuantidade(texto), { valor: quantidade, erro: null }, texto);
});

test("quantidade ambígua ou inválida é recusada com mensagem, nunca adivinhada", () => {
  for (const [texto, trecho] of [
    ["1.500", '"1.500" pode ser 1,5 ou 1500. Escreva 1,5 ou 1500.'],
    ["12.345", "pode ser 12,345 ou 12345"],
    ["-1.500", "pode ser -1,5 ou -1500"],
    ["1,2345", "três casas"],
    ["", "quantidade válida"], ["abc", "quantidade válida"], ["1 5", "quantidade válida"], ["1,5,5", "quantidade válida"],
    ["12.34,5", "quantidade válida"], ["0.500,5", "quantidade válida"], ["1.5.0", "quantidade válida"], [",", "quantidade válida"],
    ["1e3", "quantidade válida"], ["2kg", "quantidade válida"], ["99999999999", "limite"],
  ] as const) {
    const { valor, erro } = lerQuantidade(texto);
    assert.equal(valor, null, texto);
    assert.ok(erro?.includes(trecho), `${texto}: ${erro}`);
  }
  assert.match(lerQuantidadeDeVenda("0").erro ?? "", /maior que zero/);
  assert.match(lerQuantidadeDeVenda("-1").erro ?? "", /maior que zero/);
  assert.match(lerQuantidadeDeVenda("1000001").erro ?? "", /limite/);
  assert.equal(lerQuantidadeDeVenda("0,001").valor, 0.001);
});

test("todo peso de 0,001 a 20,000 vai e volta pelo campo sem perda", () => {
  for (let g = 1; g <= 20_000; g++) {
    const quantidade = g / 1000;
    const casas = quantidade.toFixed(3);
    // Como o campo mostra, como a balança escreve e com ponto (se não for ambíguo).
    const textos = [quantidadeParaCampo(quantidade), casas.replace(".", ","), ...(g < 1000 ? [casas] : [])];
    for (const texto of textos)
      if (lerQuantidade(texto).valor !== quantidade) assert.fail(`${texto} → ${lerQuantidade(texto).valor}`);
  }
});

test("preço digitado: três casas nunca viram milhar por engano", () => {
  for (const [texto, centavos] of [
    ["0.500", NaN], ["0,500", NaN], ["0.50", 50], ["0,50", 50], ["1.234", 123_400], ["1,234", NaN], ["1.234,56", 123_456],
    ["1,234.56", 123_456], ["12.34,56", NaN], ["1.2.3,45", NaN], ["9999999,99", 999_999_999], ["10000000", NaN],
  ] as const)
    assert.equal(reaisParaCentavos(texto), centavos, texto);
});

test("preço e estoque de planilha em texto: formato brasileiro, internacional e ambíguo", () => {
  const preco = (texto: string, decimal: Separador | null = null) => lerPrecoDaCelula({ texto }, decimal).valor;
  for (const [texto, centavos] of [
    ["1.234,56", 123_456], ["1,234.56", 123_456], ["R$ 1.234,56", 123_456], ["12,90", 1_290], ["12.90", 1_290], ["12", 1_200],
    ["1.234.567,89", 123_456_789], ["1,234,567.89", 123_456_789], ["0,005", 1], ["12,3456", 1_235], ["0", 0],
    ["1.234", null], ["1,234", null], ["", null], ["-1", null], ["grátis", null], ["US$ 10", null], ["1.23,45", null],
    ["12.345,6,7", null], ["99999999", null],
  ] as const)
    assert.equal(preco(texto), centavos, texto);
  // O resto do arquivo desfaz a dúvida.
  assert.deepEqual([preco("1.234", ","), preco("1.234", "."), preco("1,234", "."), preco("1,005", ",")], [123_400, 123, 123_400, 101]);
  assert.match(lerPrecoDaCelula({ texto: "1.234" }, null).erro ?? "", /pode ser 1,234 ou 1234\. Use uma célula numérica ou escreva 1234 ou 1,2340\./);
  assert.equal(preco("1,2340"), 123);
  const estoque = (texto: string, decimal: Separador | null = null) => lerEstoqueDaCelula({ texto }, decimal).valor;
  assert.deepEqual([estoque("0,500"), estoque("0.500"), estoque("10,000", ","), estoque("10,000", "."), estoque("10,000")], [0.5, 0.5, 10, 10_000, null]);
  assert.equal(separadorDecimal(["12,90", "1.500", "7"]), ",");
  assert.equal(separadorDecimal(["1,234.56"]), ".");
  assert.equal(separadorDecimal(["1.234.567"]), ",");
  assert.equal(separadorDecimal(["12,90", "12.90"]), null);
  assert.equal(separadorDecimal(["1.500", "7", "abc"]), null);
});

test("número nativo do Excel vira centavos pelos dígitos, sem conta em ponto flutuante", () => {
  const preco = (numero: number) => lerPrecoDaCelula({ texto: String(numero), numero }, ",").valor;
  // 1.005 * 100 = 100.49999999999999; o resíduo de 19,90 × 3 não tira um centavo.
  for (const [numero, centavos] of [[1.005, 101], [8.575, 858], [19.9 * 3, 5_970], [0.1 + 0.2, 30], [1234.56, 123_456], [1500, 150_000], [1e-9, 0], [-1, null], [1e20, null], [10_000_000, null]] as const)
    assert.equal(preco(numero), centavos, String(numero));
  for (let c = 0; c <= 999_999; c += 7) if (preco(c / 100) !== c) assert.fail(`centavos ${c}`);
  assert.equal(lerEstoqueDaCelula({ texto: "", numero: 1.234 }, ",").valor, 1.234);
  assert.equal(lerEstoqueDaCelula({ texto: "", numero: 1 / 3 }, null).valor, 0.333);
});

type Valor = string | number | [valor: number, formato: string] | null;
function planilha(linhas: Valor[][], bookType: "xlsx" | "xls") {
  const folha: XLSX.WorkSheet = {};
  linhas.forEach((linha, l) =>
    linha.forEach((valor, c) => {
      if (valor === null) return;
      folha[XLSX.utils.encode_cell({ r: l, c })] = Array.isArray(valor)
        ? { t: "n", v: valor[0], z: valor[1] }
        : { t: typeof valor === "number" ? "n" : "s", v: valor };
    }),
  );
  folha["!ref"] = XLSX.utils.encode_range({ r: 0, c: 0 }, { r: linhas.length - 1, c: linhas[0].length - 1 });
  const livro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(livro, folha, "Produtos");
  return XLSX.write(livro, { type: "buffer", bookType }) as Buffer;
}
function importar(conteudo: Buffer | string, nome: string) {
  const arquivo = parseFileBuffer(Buffer.from(conteudo), nome);
  return { arquivo, ...normalizeRows(arquivo.rows, autoDetectMapping(arquivo.headers), arquivo.headers.length) };
}
const CABECALHO = ["Codigo", "Nome", "Custo", "Venda", "Estoque", "EAN"];

for (const formato of ["xlsx", "xls"] as const)
  test(`arquivo .${formato}: células numéricas valem pelo valor, não pelo texto formatado`, () => {
    const { normalized, errors } = importar(
      planilha(
        [
          CABECALHO,
          // Antes: o texto "1,234.56" deste formato era gravado como R$ 1,23.
          [[7, "00000"], "Geladeira", [999.9, "#,##0.00"], [1234.56, "#,##0.00"], [1500, "#,##0"], 7891234567890],
          ["B", "Queijo", [18.255, '"R$" #,##0.00'], [19.9 * 3, "0.00"], [0.305, "0.0"], null],
          [null, null, null, null, null, null],
          ["C", "Texto BR", "1.234,50", "R$ 2.345,67", "10,000", "789"],
          ["D", "Data", 1, [45778, "d-mmm"], 1, null],
          ["E", "Percentual", 1, 2, [0.5, "0%"], null],
          ["F", "Sem custo", null, 5, null, null],
        ],
        formato,
      ),
      `tabela.${formato}`,
    );
    const resumo = normalized.map((r) => [r.codigo, r.precoCustoCentavos, r.precoVendaCentavos, r.estoqueAtual, r.codigoBarras]);
    assert.deepEqual(resumo, [
      ["00007", 99_990, 123_456, 1_500, "7891234567890"],
      ["B", 1_826, 5_970, 0.305, ""],
      ["C", 123_450, 234_567, 10, "789"],
      ["F", 0, 500, 0, ""],
    ]);
    // O número da linha é o do Excel, mesmo com linha em branco no meio.
    assert.deepEqual(errors.map((e) => e.line), [6, 7]);
    assert.match(errors[0].message ?? "", /"Data" não foi importado\. Preço de venda: .*não é um número/);
    assert.match(errors[1].message ?? "", /Estoque atual: "50%" não é um número/);
  });

test("planilha com texto internacional, ambíguo ou inválido", () => {
  const internacional = importar(
    planilha([CABECALHO, ["A", "Tv", "999.90", "1,234.56", "1,500", null], ["B", "Cabo", "1,000", "2,000", "3", null]], "xlsx"),
    "us.xlsx",
  );
  assert.deepEqual(
    internacional.normalized.map((r) => [r.precoCustoCentavos, r.precoVendaCentavos, r.estoqueAtual]),
    [[99_990, 123_456, 1_500], [100_000, 200_000, 3]],
  );
  const ambigua = importar(
    planilha([CABECALHO, ["A", "Tv", "1", "1.234", "1.500", null], ["B", "Cabo", "x", "5", "-2", null], ["C", "Fio", "1", "5", "2", null]], "xlsx"),
    "ambigua.xlsx",
  );
  assert.deepEqual(ambigua.normalized.map((r) => r.codigo), ["C"], "só a linha legível entra");
  assert.match(ambigua.errors[0].message ?? "", /Preço de venda: "1\.234" pode ser 1,234 ou 1234.*Estoque atual: "1\.500" pode ser 1,5 ou 1500/);
  // Antes: custo ilegível e estoque negativo eram gravados como zero.
  assert.match(ambigua.errors[1].message ?? "", /Preço de custo: "x" não é um número; Estoque atual: "-2" é negativo/);
});

test("código com máscara do Excel continua como aparece; só a notação científica vira dígitos", () => {
  const { normalized, errors } = importar(
    planilha([
      CABECALHO,
      [[12, '"REF"0000'], "Com prefixo", 1, 2, 1, null],
      [[1012100, '0000"."00"."00'], "Com pontos", 1, 2, 1, null],
      [1.01, "Com decimal", 1, 2, 1, null],
      [7891234567890, "Longo", 1, 2, 1, 7891234567890],
      [2e15, "Longo demais", 1, 2, 1, null],
    ], "xlsx"),
    "codigos.xlsx",
  );
  assert.deepEqual(errors.map((e) => e.line), [6]);
  assert.match(errors[0].message ?? "", /mais de 15 dígitos/);
  assert.deepEqual(normalized.map((r) => r.codigo), ["REF0012", "0101.21.00", "1.01", "7891234567890"]);
  assert.equal(normalized[3].codigoBarras, "7891234567890");
});

test("célula de erro do Excel recusa a linha; resíduo de fórmula não muda o centavo", () => {
  const folha = XLSX.utils.aoa_to_sheet([["Codigo", "Nome", "Custo", "Venda", "Estoque"], ["", "Sem código", 1, 2, 3], ["B", "Fio", 0.7 * 1.15, 2, 3]]);
  folha.A2 = { t: "e", v: 0x2a, w: "#N/A" };
  // O código de barras não é gravado: um erro nele não recusa o produto.
  folha.F1 = { t: "s", v: "EAN" };
  folha.F3 = { t: "e", v: 0x2a, w: "#N/A" };
  folha["!ref"] = "A1:F3";
  const livro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(livro, folha, "P");
  const { normalized, errors } = importar(XLSX.write(livro, { type: "buffer", bookType: "xlsx" }) as Buffer, "erro.xlsx");
  assert.match(errors[0].message ?? "", /há célula com erro \(#N\/A\)/);
  assert.ok(0.7 * 1.15 < 0.805, "em ponto flutuante, arredondaria para 80 centavos");
  assert.deepEqual(normalized.map((r) => [r.codigo, r.precoCustoCentavos]), [["B", 81]]);
});

test("a pista do separador vale entre custo e venda, e célula numérica não serve de pista", () => {
  const linha = (custo: string | number, venda: string) =>
    importar(planilha([CABECALHO, ["A", "Tv", custo, venda, 1, null]], "xlsx"), "pista.xlsx");
  assert.equal(linha("1.234", "12,90").normalized[0].precoCustoCentavos, 123_400);
  assert.equal(linha("12,90", "1.234").normalized[0].precoVendaCentavos, 123_400);
  assert.match(linha(12.9, "1.234").errors[0].message ?? "", /pode ser 1,234 ou 1234/);
});

test("CSV salvo pelo Excel em Windows-1252 mantém os acentos", () => {
  const latino = Buffer.from("Código;Descrição;Custo;Preço de venda\n1;Pão de açúcar;1,00;2,50\n", "latin1");
  const { normalized, errors } = importar(latino, "latino.csv");
  assert.deepEqual([errors, normalized.map((r) => [r.codigo, r.nome, r.precoVendaCentavos])], [[], [["1", "Pão de açúcar", 250]]]);
  assert.deepEqual(parseProdutosCsv(textoDoCsv(latino)).rows.map((r) => r.nome), ["Pão de açúcar"]);
  assert.equal(textoDoCsv(Buffer.from("\uFEFFPão €", "utf8")), "Pão €");
});

test("CSV: vírgula decimal sem aspas desloca as colunas e recusa a linha", () => {
  const texto = "Codigo,Nome,Custo,Venda\n1,Queijo,18,90,28,90\n2,Pão,1.00,2.50\n";
  const { normalized, errors } = importar(texto, "deslocado.csv");
  assert.deepEqual([errors.map((e) => e.line), normalized.map((r) => [r.codigo, r.precoVendaCentavos])], [[2], [["2", 250]]]);
  assert.match(errors[0].message ?? "", /mais colunas que no cabeçalho/);
  // A última célula vazia também denuncia o deslocamento: 28,90 viraria 28 e o estoque, 90.
  const vazia = importar("Codigo,Produto,Preco de venda,Estoque,Obs\n1,Arroz,28,90,10,\n", "vazia.csv");
  assert.deepEqual([vazia.normalized.length, vazia.errors.length], [0, 1]);
  // Com ponto e vírgula a vírgula não separa colunas: uma anotação à direita é ignorada.
  const nota = importar("Codigo;Nome;Venda\n1;Pão;28,90;conferir\n", "nota.csv");
  assert.deepEqual([nota.errors, nota.normalized[0].precoVendaCentavos], [[], 2_890]);
  const rapida = parseProdutosCsv(texto);
  assert.deepEqual(rapida.rows.map((r) => [r.line, r.codigo]), [[3, "2"]]);
  assert.match(rapida.logs.at(-1)?.message ?? "", /mais colunas que no cabeçalho/);
});

test("CSV: vírgula partida é recusada mesmo quando a linha não passa do cabeçalho", () => {
  const recusadas = (linhas: string[]) => {
    const { normalized, errors } = importar(linhas.join("\n"), "partida.csv");
    return [errors.map((e) => e.line), normalized.map((r) => [r.precoVendaCentavos, r.estoqueAtual])];
  };
  const NCE = "Codigo,Nome,Venda,Estoque,Obs";
  // Cinco colunas no cabeçalho e cinco na linha: 28,90 seria venda de 28 e estoque de 90.
  assert.deepEqual(recusadas([NCE, "1,Queijo,28,90,10", "2,Pão,0,75,30"]), [[2, 3], []]);
  // A coluna do fim vazia, ou nem escrita, também não denuncia pela contagem.
  assert.deepEqual(recusadas(["Codigo,Nome,Venda,Estoque", "1,Queijo,28,90", "2,Pão,5,50"]), [[2, 3], []]);
  // Uma linha inteira no meio do arquivo não serve de prova se outra passou do cabeçalho.
  assert.deepEqual(recusadas(["Codigo,Nome,Venda,Estoque", "1,Queijo,28,90", "2,Pão,5,50,10", "3,Leite,4,"]), [[2, 3], [[400, 0]]]);
  // Com prova de que a vírgula só separa colunas, preço inteiro vale: ponto, aspas ou unidade no lugar.
  assert.deepEqual(recusadas([NCE, "1,Queijo,28,90,", "2,Pão,0.75,30,"]), [[], [[2_800, 90], [75, 30]]]);
  assert.deepEqual(recusadas([NCE, "1,Queijo,28,90,", '2,Pão,"0,75",30,']), [[], [[2_800, 90], [75, 30]]]);
  assert.deepEqual(recusadas(["Codigo,Nome,Custo,Venda,Un,Estoque", "1,Queijo,20,28,KG,90"]), [[], [[2_800, 90]]]);
  // Um programa que sempre escreve todas as colunas: 100 não pode ser centavo de nada.
  assert.deepEqual(recusadas([NCE, "1,Queijo,28,90,", "2,Pão,1,100,"]), [[], [[2_800, 90], [100, 100]]]);
  // Entre aspas, ou com ponto e vírgula, o preço chega inteiro.
  assert.deepEqual(recusadas([NCE, '1,Queijo,"28,90",10,']), [[], [[2_890, 10]]]);
  assert.deepEqual(recusadas([NCE.replaceAll(",", ";"), "1;Queijo;28,90;;", "2;Pão;28;90;"]), [[], [[2_890, 0], [2_800, 90]]]);

  const rapida = parseProdutosCsv("Codigo,Nome,Categoria,Custo,Preço de venda,Unidade\n1,Queijo,Frios,18,90,28\n2,Pão,Padaria,1,2,UN\n");
  assert.deepEqual(rapida.rows.map((r) => [r.codigo, r.precoVendaCentavos]), [["2", 200]]);
  assert.match(rapida.logs.find((l) => l.line === 2)?.message ?? "", /Linha recusada: "1".*unidade "28" não reconhecida/);
});

test("CSV: separador do cabeçalho ignora vírgula entre aspas e aceita tabulação", () => {
  const aspas = importar('Codigo;Nome;"Preço de venda (R$, à vista, balcão)"\n1;Queijo;28,90\n', "aspas.csv");
  assert.equal(aspas.arquivo.headers.length, 3);
  const tab = importar("Codigo\tNome\tVenda\n1\tQueijo\t28,90\n", "tab.csv");
  assert.deepEqual([tab.errors, tab.normalized[0].precoVendaCentavos], [[], 2_890]);
});

test("arquivo .xls que por dentro é texto, HTML ou XML mantém centavos e zeros à esquerda", () => {
  const linhas = [["Codigo", "Nome", "Custo", "Venda"], ["001", "Queijo", "18,90", "28,90"], ["002", "Geladeira", "999,00", "1.234,56"]];
  const texto = linhas.map((l) => l.join("\t")).join("\r\n");
  const html = `<html><body><table>${linhas.map((l) => `<tr>${l.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table></body></html>`;
  const xml = `<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="P"><Table>${linhas
    .map((l) => `<Row>${l.map((c) => `<Cell><Data ss:Type="String">${c}</Data></Cell>`).join("")}</Row>`)
    .join("")}</Table></Worksheet></Workbook>`;
  const casos: [string, Buffer][] = [
    ["tabulação", Buffer.from(texto)],
    ["Windows-1252", Buffer.from(texto.replace("Queijo", "Pão"), "latin1")],
    ["Texto Unicode do Excel", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(texto, "utf16le")])],
    ["ponto e vírgula", Buffer.from(texto.replaceAll("\t", ";"))],
    ["HTML", Buffer.from(html)],
    ["XML 2003", Buffer.from(xml)],
  ];
  for (const [nome, bytes] of casos) {
    // Antes: 28,90 virava R$ 2.890,00 e 1.234,56 virava R$ 1,23.
    const { normalized, errors } = importar(bytes, "relatorio.xls");
    assert.deepEqual(
      [errors, normalized.map((r) => [r.codigo, r.precoCustoCentavos, r.precoVendaCentavos])],
      [[], [["001", 1_890, 2_890], ["002", 99_900, 123_456]]],
      nome,
    );
  }
  // Planilha antiga em texto (SYLK) continua lida como planilha; um CSV que começa com ID;P, como CSV.
  const livro = XLSX.read(planilha([["ID", "Produto", "Venda"], ["001", "Queijo", 28.9]], "xlsx"), { type: "buffer" });
  const sylk = importar(Buffer.from(XLSX.write(livro, { type: "string", bookType: "sylk" }) as string), "antigo.xls");
  assert.deepEqual([sylk.errors, sylk.normalized.map((r) => [r.nome, r.precoVendaCentavos])], [[], [["Queijo", 2_890]]]);
  const escape = 'ID;PWXL;N;E\nC;Y1;X1;K"Produto"\nC;Y1;X2;K"Venda"\nC;Y2;X1;K"P\u001bNDao"\nC;Y2;X2;K28.9\nE\n';
  assert.deepEqual(importar(Buffer.from(escape, "latin1"), "acento.xls").normalized.map((r) => [r.nome, r.precoVendaCentavos]), [["Pão", 2_890]]);
  const id = importar("ID;Produto;Venda\n001;Queijo;28,90\n", "id.xls");
  assert.deepEqual([id.errors, id.normalized.map((r) => [r.codigo, r.precoVendaCentavos])], [[], [["001", 2_890]]]);
  // A regra da vírgula partida vale para o texto em .xls.
  assert.equal(importar("Codigo,Nome,Venda,Estoque,Obs\n1,Queijo,28,90,10\n", "virgula.xls").normalized.length, 0);
});

test("unidade ou status desconhecido recusa a linha; vazio e apelidos comuns valem", () => {
  const { normalized, errors } = importar(
    "Codigo;Nome;Venda;Unidade;Status\n1;A;1,00;UND;Ativo\n2;B;1,00;Kgs.;Inativo\n3;C;1,00;;\n4;D;1,00;LT;Ativo\n5;E;1,00;UN;Suspenso\n6;F;1,00;Peças;Ativo\n7;G;1,00;Caixas;Ativo\n",
    "unidades.csv",
  );
  assert.deepEqual(normalized.map((r) => [r.codigo, r.unidadeMedida, r.ativo]), [["1", "UN", true], ["2", "KG", false], ["3", "UN", true], ["6", "UN", true], ["7", "CX", true]]);
  assert.deepEqual(errors.map((e) => e.line), [5, 6]);
});

test("fórmula gravada sem resultado recusa a linha em vez de valer zero", () => {
  const pacote = XLSX.CFB.read(planilha([CABECALHO, ["A", "Tv", 4, 5, 1, null], ["B", "Fio", 1, 5, 2, null]], "xlsx"), { type: "buffer" });
  const folha = XLSX.CFB.find(pacote, "/xl/worksheets/sheet1.xml")!;
  const xml = Buffer.from(folha.content as Uint8Array).toString("utf8").replace(/(<c r="C2"[^>]*>)<v>4<\/v>/, "$1<f>D2*2</f>");
  assert.match(xml, /<f>D2\*2<\/f><\/c>/);
  folha.content = Buffer.from(xml);
  folha.size = folha.content.length;
  const { normalized, errors } = importar(XLSX.CFB.write(pacote, { type: "buffer", fileType: "zip" }) as Buffer, "formula.xlsx");
  assert.deepEqual(normalized.map((r) => r.codigo), ["B"]);
  assert.deepEqual(errors.map((e) => e.line), [2]);
  assert.match(errors[0].message ?? "", /fórmula sem resultado\. Abra e salve o arquivo no Excel/);
});

test("CSV: a linha informada é a do arquivo, e o peso não decide o formato do preço", () => {
  const { normalized, errors } = importar("Codigo;Nome;Custo;Venda;Estoque\n\n1;Queijo;1,00;2,00;0,500\n\n2;Ruim;x;2,00;1\n", "linhas.csv");
  assert.deepEqual([normalized.map((r) => r.line), errors.map((e) => e.line)], [[3], [5]]);
  // Antes: o ponto de "0.500" fazia o preço "1.234" ser gravado como R$ 1,23.
  const peso = importar("Codigo;Nome;Custo;Venda;Estoque\n1;Queijo;;1.234;0.500\n", "peso.csv");
  assert.equal(peso.normalized.length, 0);
  assert.match(peso.errors[0].message ?? "", /Preço de venda: "1\.234" pode ser 1,234 ou 1234/);
});

test("CSV brasileiro (ponto e vírgula) e internacional", () => {
  const br = importar("\uFEFFCodigo;Nome;Custo;Venda;Estoque\r\n1;Queijo;18,00;1.234,56;12,500\r\n2;Pão;0,35;0,75;1.500\r\n", "br.csv");
  assert.deepEqual(br.normalized.map((r) => [r.precoCustoCentavos, r.precoVendaCentavos, r.estoqueAtual]), [[1_800, 123_456, 12.5], [35, 75, 1_500]]);
  const us = importar('Codigo,Nome,Custo,Venda,Estoque\n1,Cheese,18.00,"1,234.56","1,500"\n', "us.csv");
  assert.deepEqual(us.normalized.map((r) => [r.precoCustoCentavos, r.precoVendaCentavos, r.estoqueAtual]), [[1_800, 123_456, 1_500]]);

  const rapida = parseProdutosCsv("Código;Nome;Custo;Preço\n1;Queijo;28,90;1.045,00\n2;Ruim;x;1,00\n");
  assert.deepEqual(rapida.rows.map((r) => [r.codigo, r.precoCustoCentavos, r.precoVendaCentavos]), [["1", 2_890, 104_500]]);
  assert.match(rapida.logs.at(-1)?.message ?? "", /"2", custo: "x" não é um número/);
  const duvida = parseProdutosCsv('Código,Nome,Custo,Preço\n1,Mesa,"1,00","1.234"\n2,Banco,1.00,1.234\n');
  assert.equal(duvida.rows.length, 0, "arquivo que mistura os formatos não desfaz a ambiguidade");
});
