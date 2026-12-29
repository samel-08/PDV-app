# Como o sistema lê números

Regra única para quantidades, preços e estoques, digitados ou importados. Ela
fica em `src/lib/numero.ts`; `src/lib/dinheiro.ts` a aplica aos valores em reais.

**Princípio:** o texto é lido pelos dígitos, e nenhum separador é descartado para
fazer o número caber. Se o texto puder ser dois números diferentes, ele é
recusado com uma mensagem que mostra as duas leituras.

## Regra dos separadores

| Texto | Leitura | Motivo |
| --- | --- | --- |
| `1.234,56` e `1,234.56` | 1234,56 | Com os dois separadores, o último é o decimal. |
| `1.234.567` | 1234567 | Separador repetido só pode ser milhar. |
| `1,5`, `1.5`, `0,500`, `0.500` | 1,5 e 0,5 | Sozinho, é decimal. Milhar não começa com zero. |
| `1.500` | Depende do campo | Sozinho e seguido de três dígitos, pode ser 1,5 ou 1500. |
| `12.34,5`, `1 5`, `2kg` | Recusado | Não formam um número. |

Só o caso `1.500` muda conforme o campo:

| Onde | `1,500` | `1.500` |
| --- | --- | --- |
| Quantidade e estoque digitados | 1,5 (como na balança) | **Recusado:** 1,5 ou 1500? |
| Preço digitado (no máximo duas casas) | **Recusado** | R$ 1.500,00 |
| Planilha que mostra o separador decimal | Conforme a planilha | Conforme a planilha |
| Planilha que não mostra | **Recusado** | **Recusado** |

## Quantidades

- Até três casas decimais: gramas, quando a unidade é kg. Uma quarta casa
  diferente de zero é recusada, não arredondada.
- No carrinho, a quantidade precisa ser maior que zero. O menor peso é 0,001.
- O campo do carrinho guarda o que a pessoa digitou. Enquanto o texto não for uma
  quantidade válida, o total mostra "—" e a venda não fecha. Ao sair do campo,
  `0.500` passa a aparecer como `0,5`.
- Os botões de mais e menos andam de 0,1 em 0,1.

## Planilhas

- **Célula numérica do Excel:** vale o número guardado, não o texto formatado. O
  número é convertido pelos 15 algarismos que o Excel mostra, sem multiplicar em
  ponto flutuante.
- **Célula de texto e CSV:** vale a regra acima. Se alguma célula de preço, custo
  ou estoque do arquivo mostra o separador decimal (`12,90`), ele resolve os casos
  como `1.500`. Se o arquivo mistura os dois formatos, esses casos são recusados.
- **Mais de duas casas no preço** (resultado de fórmula): arredonda meio centavo
  para cima. No estoque, arredonda para três casas.
- **Célula vazia** vale zero no custo e no estoque. No preço de venda, é erro.
- **Datas, percentuais, negativos e textos** em campos numéricos recusam a linha,
  com o motivo e o número da linha no arquivo. As outras linhas são importadas.
- **CSV:** aceita vírgula ou ponto e vírgula entre as colunas, conforme o cabeçalho.
- **Códigos numéricos longos** (código de barras) entram com todos os dígitos.

## APIs

As APIs recebem números JSON com ponto decimal. Esta regra vale para texto
digitado e arquivos, antes de chegar a elas.
