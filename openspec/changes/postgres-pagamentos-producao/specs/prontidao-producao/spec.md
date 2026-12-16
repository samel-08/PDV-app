## ADDED Requirements

### Requirement: Health checks sem dados sensíveis
`/api/health` MUST responder sem consultar o banco e `/api/health/ready` MUST responder 503 enquanto banco, versão do schema ou configuração de produção falharem, sem expor mensagens, versões ou segredos.

#### Scenario: Simulação ligada em produção
- **WHEN** `NODE_ENV=production` e `PDV_PAGAMENTO_SIMULADO=true`
- **THEN** o readiness responde 503 com `configuracao: falha`
