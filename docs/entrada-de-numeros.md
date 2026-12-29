# Como o sistema lê números

Regra única para quantidades, preços e estoques, digitados ou importados. Ela
fica em `src/lib/numero.ts`; `src/lib/dinheiro.ts` a aplica aos valores em reais.

**Princípio:** o texto é lido pelos dígitos, e nenhum separador é descartado para
fazer o número caber. Se o texto puder ser dois números diferentes, ele é
recusado. Nas quantidades e nas planilhas, a mensagem mostra as duas leituras.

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
- Os botões de mais e menos andam de 0,1 em 0,1. Com quantidade inválida, eles ficam
  desligados, e somar o mesmo produto é recusado: o erro nunca some sozinho.

## Planilhas

- **Célula numérica do Excel:** vale o número guardado, não o texto formatado. O
  número é convertido pelos 15 algarismos que o Excel mostra, sem multiplicar em
  ponto flutuante.
- **Célula de texto e CSV:** vale a regra acima. Se alguma célula mostra o separador
  decimal (`12,90`), ele resolve os casos como `1.500`. Se o arquivo mistura os dois
  formatos, esses casos são recusados. Preço e custo só aceitam a pista de outros
  preços: um peso `0.500` não prova nada sobre o preço `1.234`. O estoque aceita a
  pista de qualquer uma dessas colunas.
- **Mais de duas casas no preço** (resultado de fórmula): arredonda meio centavo
  para cima. No estoque, arredonda para três casas.
- **Célula vazia** vale zero no custo e no estoque. No preço de venda, é erro.
- **Modo "atualizar", coluna sem mapear:** o produto mantém o que tem, seja custo,
  unidade, status, estoque ou categoria. Com a coluna mapeada, unidade e status vazios
  também são mantidos, mas **custo e estoque vazios viram zero**.
- **Unidade ou status que o sistema não conhece** (`LT`, `PCT`, `FD`, `DZ`, `Suspenso`) recusa
  a linha. O sistema trabalha com UN, KG, G e CX: troque a unidade no arquivo ou deixe a
  coluna sem mapear.
- **Fórmula gravada sem resultado e célula com erro** (`#N/A`) recusam a linha. No
  primeiro caso, abra e salve o arquivo no Excel.
- **Traço no lugar de zero** (`-` ou `R$ -`), comum no formato contábil, recusa a
  linha quando a célula é texto.
- **Datas, percentuais, negativos e textos** em campos numéricos recusam a linha,
  com o motivo e o número da linha no arquivo. As outras linhas são importadas.
- **CSV:** aceita ponto e vírgula, vírgula ou tabulação entre as colunas, conforme o
  cabeçalho, em UTF-8 ou Windows-1252 (o padrão do Excel em português).
- **CSV separado por vírgulas:** `28,90` sem aspas ocupa duas colunas e seria lido como
  28. A linha com mais colunas que o cabeçalho é recusada. Um preço ou estoque inteiro
  seguido de uma coluna com um ou dois dígitos também é recusado, a menos que algo prove
  que a vírgula só separa colunas:
  - algum preço do arquivo usa ponto decimal (`28.00`) ou traz a vírgula entre aspas;
  - a unidade da linha (`UN`, `KG`) está na coluna dela, à direita do valor;
  - todas as linhas têm exatamente as colunas do cabeçalho, e ao menos uma não poderia
    ser um preço partido.

  **Limites:** um arquivo em que toda linha tem um valor inteiro seguido de um ou dois
  dígitos pode ser recusado sem estar errado, e um arquivo corrigido pela metade pode
  passar. Prefira ponto e vírgula.
- **Arquivo `.xls` que por dentro é texto, HTML ou XML**, comum em relatórios de outros
  sistemas, é lido como texto: valem as regras acima, e o código mantém os zeros à
  esquerda.
- **Códigos** entram como aparecem no Excel, com a máscara (`REF0012`). Os muito longos,
  que o Excel mostra como `7,89E+12`, entram com todos os dígitos,
  até 15; acima disso, use uma coluna de texto. A coluna "Código de
  barras" ainda não é gravada: para usar o código de barras, mapeie-o como código.

## O que o relatório da importação garante

As linhas são gravadas em lotes, e o relatório só conta o que ficou no banco. Se uma
linha é recusada, as outras do lote entram. Se o banco ficar ocupado no meio, o que já
entrou fica, e as linhas restantes aparecem como não gravadas: importe-as de novo.

## APIs

As APIs recebem números JSON com ponto decimal. Esta regra vale para texto
digitado e arquivos, antes de chegar a elas.
