## ADDED Requirements

### Requirement: Conversão reconciliada
A migração MUST converter cada valor gravado sem recalcular o histórico e MUST ser desfeita se linhas, somas por empresa ou regras de fechamento diferirem depois da conversão.

#### Scenario: Subtotal antigo diferente da regra nova
- **WHEN** um item foi gravado com R$ 5,00 e a regra nova daria R$ 5,01
- **THEN** o item continua com 500 centavos

### Requirement: Divergências anteriores bloqueiam
Divergências já existentes MUST bloquear a migração sem alterar o banco e MUST ser listadas. Só o aceite explícito permite prosseguir.

#### Scenario: Fração de centavo
- **WHEN** um produto tem custo 0,355
- **THEN** a migração para, informa o registro e o banco permanece na v5

### Requirement: Formatos sempre iguais
O banco MUST preencher os centavos quando só os reais forem gravados e MUST recusar valores divergentes.

#### Scenario: Aplicativo anterior vende num banco v6
- **WHEN** a v5 grava uma venda
- **THEN** os centavos são preenchidos e a conferência não encontra divergências

### Requirement: Volta para a v5
O sistema MUST oferecer um comando que restaura o schema v5 mantendo as vendas feitas na v6.

#### Scenario: Volta e nova atualização
- **WHEN** o banco volta para a v5 e é atualizado de novo
- **THEN** todos os valores são preservados
