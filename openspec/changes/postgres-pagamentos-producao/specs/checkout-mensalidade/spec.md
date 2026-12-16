## ADDED Requirements

### Requirement: Licença liberada só pelo provedor
A licença MUST mudar apenas pelo processamento de um evento do provedor (webhook autenticado ou simulador em ambiente simulado) e MUST NOT mudar por checkout ou consulta de status.

#### Scenario: Polling do navegador
- **WHEN** a tela consulta o status de uma cobrança pendente
- **THEN** status e vencimento permanecem inalterados

### Requirement: Checkout idempotente com preço do servidor
O checkout MUST usar o valor do plano definido na plataforma e MUST devolver a mesma cobrança para a mesma chave de idempotência.

#### Scenario: Duplo clique
- **WHEN** duas requisições simultâneas usam a mesma chave
- **THEN** existe uma única cobrança

#### Scenario: Plano sem valor
- **WHEN** o plano não tem mensalidade definida
- **THEN** o checkout responde 409

### Requirement: Estados de pagamento
Cobranças MUST suportar PENDENTE, PAGO, CANCELADO, EXPIRADO e ESTORNADO com transições atômicas.

#### Scenario: Estorno
- **WHEN** uma cobrança paga é estornada
- **THEN** a licença perde exatamente os dias concedidos e o estorno repetido não altera mais nada

#### Scenario: Confirmações concorrentes
- **WHEN** dois eventos diferentes confirmam a mesma cobrança ao mesmo tempo
- **THEN** a licença é renovada uma única vez

### Requirement: Acesso restrito ao administrador da empresa
As rotas de assinatura MUST aceitar somente ADMINISTRADOR e MUST operar apenas cobranças da empresa da sessão.

#### Scenario: Outra empresa
- **WHEN** a loja B tenta simular evento numa cobrança da loja A
- **THEN** a resposta é 404 e nada muda
