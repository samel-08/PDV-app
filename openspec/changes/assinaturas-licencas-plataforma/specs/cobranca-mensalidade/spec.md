## ADDED Requirements

### Requirement: Webhook autenticado e idempotente
O processamento de eventos de pagamento MUST validar a autenticidade do provedor e MUST renovar a licença no máximo uma vez por cobrança.

#### Scenario: Evento repetido
- **WHEN** o mesmo evento é entregue duas vezes
- **THEN** a segunda entrega retorna DUPLICADO e o vencimento não muda

#### Scenario: Assinatura inválida
- **WHEN** o corpo chega sem assinatura válida
- **THEN** a resposta é 401 e nenhum evento é registrado

### Requirement: Separação dos pagamentos das vendas
A cobrança da mensalidade MUST usar `CobrancaLicenca`/`WebhookEvent` e MUST NOT ler ou gravar `PagamentoVenda`.

#### Scenario: Mensalidade paga
- **WHEN** uma cobrança da mensalidade é confirmada
- **THEN** nenhum pagamento de venda do lojista é criado ou alterado
