## ADDED Requirements

### Requirement: Situação calculada no servidor
O sistema SHALL calcular a situação da licença da empresa autenticada a cada requisição, a partir do status gravado, do vencimento e da configuração.

#### Scenario: Aviso antes do vencimento
- **WHEN** faltam até `PDV_LICENCA_AVISO_DIAS` (padrão 3) dias para o vencimento
- **THEN** a situação é A_VENCER, a operação continua e a interface mostra o aviso

#### Scenario: Tolerância
- **WHEN** o vencimento passou há menos de `PDV_LICENCA_TOLERANCIA_DIAS`
- **THEN** a situação é EM_TOLERANCIA e a operação continua

### Requirement: Restrição operacional sem perda de dados
Com licença vencida, suspensa ou cancelada, o servidor MUST recusar escritas com 402 `LICENCA_RESTRITA`, exceto fechar o caixa e sair, e MUST manter leituras e exportação.

#### Scenario: Venda bloqueada por chamada direta
- **WHEN** um usuário de empresa com licença vencida chama `POST /api/vendas`
- **THEN** a resposta é 402 e nada é gravado

#### Scenario: Consulta e fechamento
- **WHEN** a mesma empresa consulta histórico, exporta vendas ou fecha o caixa
- **THEN** as operações são concluídas

### Requirement: Isolamento entre empresas
A restrição de uma empresa MUST NOT afetar outra.

#### Scenario: Empresa B continua operando
- **WHEN** a licença da empresa A vence
- **THEN** a empresa B continua gravando normalmente
