## ADDED Requirements

### Requirement: Valores operacionais em centavos inteiros
O sistema MUST calcular e ler preços, vendas, pagamentos, troco, caixa, custos e relatórios em centavos inteiros. As APIs MUST continuar recebendo e devolvendo reais.

#### Scenario: Venda por peso com vários pagamentos
- **WHEN** uma venda de 0,305 kg a R$ 32,90 e 3 unidades a R$ 0,10 é paga com cinco formas
- **THEN** o total é R$ 10,33 e a soma dos pagamentos é igual ao total mais o troco

### Requirement: Arredondamento único
O subtotal MUST arredondar meio centavo para cima, com quantidade em milésimos, e nenhuma soma MUST ser arredondada depois.

#### Scenario: Meio centavo exato
- **WHEN** 0,5 unidade custa R$ 10,01
- **THEN** o subtotal é R$ 5,01

### Requirement: Entrada sem ambiguidade
O sistema MUST recusar valores com mais de duas casas, negativos ou ambíguos.

#### Scenario: Texto ambíguo
- **WHEN** o operador digita `1,005`
- **THEN** o valor é recusado

### Requirement: Leitura única de números
Quantidades, preços e estoques digitados ou importados MUST seguir a mesma regra de separadores, sem descartar nenhum. Texto que possa ser dois números MUST ser recusado; em quantidades e planilhas, a mensagem MUST mostrar as duas leituras.

#### Scenario: Quantidade fracionária
- **WHEN** o operador digita `1,5`, `1.5`, `0,500` ou `0.500`
- **THEN** a quantidade é 1,5 ou 0,5

#### Scenario: Quantidade ambígua
- **WHEN** o operador digita `1.500`
- **THEN** o campo pede para escrever 1,5 ou 1500, e a venda não fecha

#### Scenario: Excel com separador de milhar
- **WHEN** uma célula numérica guarda 1234,56 e mostra `1,234.56`
- **THEN** o preço importado é R$ 1.234,56

#### Scenario: Valor ilegível na planilha
- **WHEN** o preço, o custo ou o estoque de uma linha não pode ser lido
- **THEN** a linha é recusada com o motivo, e nenhum zero é gravado no lugar

#### Scenario: Código com máscara
- **WHEN** a célula de código guarda 12 com a máscara `"REF"0000`
- **THEN** o código importado é `REF0012`, e nenhum outro produto é alterado

#### Scenario: Vírgula decimal sem aspas em CSV de vírgulas
- **WHEN** a linha é `1,Queijo,28,90,10`, com cinco colunas no cabeçalho, e nada no arquivo prova que a vírgula só separa colunas
- **THEN** a linha é recusada, e R$ 28,00 não é gravado

#### Scenario: Texto com extensão .xls
- **WHEN** um arquivo `.xls` contém texto, HTML ou XML com `28,90` e `1.234,56`
- **THEN** os preços são R$ 28,90 e R$ 1.234,56

#### Scenario: Atualização sem todas as colunas
- **WHEN** o modo "atualizar" roda sem mapear custo, unidade, status ou estoque
- **THEN** o produto mantém os valores que tinha

#### Scenario: Unidade desconhecida
- **WHEN** a unidade da linha é `LT`
- **THEN** a linha é recusada, e a unidade não vira UN
