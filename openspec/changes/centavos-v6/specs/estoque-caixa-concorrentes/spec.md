## ADDED Requirements

### Requirement: Estoque sob concorrência
Vendas e ajustes simultâneos MUST NOT perder movimentações nem vender além do saldo quando o estoque negativo não é permitido.

#### Scenario: Doze vendas para cinco unidades
- **WHEN** 12 vendas simultâneas disputam 5 unidades
- **THEN** 5 são concluídas, 7 são recusadas e o saldo é zero

### Requirement: Finalização única
Envios simultâneos com a mesma chave MUST gerar uma só venda.

#### Scenario: Clique repetido
- **WHEN** a mesma finalização chega 6 vezes em paralelo
- **THEN** todas recebem a mesma venda e há uma só baixa

### Requirement: Fechamento consistente
O saldo esperado MUST ser igual à soma das movimentações do caixa, mesmo com vendas, sangrias e reforços em andamento.

#### Scenario: Fechamento durante vendas
- **WHEN** o caixa é fechado junto com outras operações
- **THEN** o que entrou antes está no saldo e o restante é recusado
