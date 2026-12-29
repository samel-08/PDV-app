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
