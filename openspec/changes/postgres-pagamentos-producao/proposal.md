## Why

A entrega anterior deixou assinaturas, licenças e o painel da plataforma prontos, mas com SQLite, cobrança apenas criada pelo painel e sem roteiro de produção. Para o primeiro cliente pagante faltam: banco PostgreSQL com migração e transferência seguras, checkout da mensalidade pelo próprio lojista com todos os estados de pagamento, e verificações mínimas de produção.

## What Changes

- Schema v4 (SQLite 005 incremental a partir de v2/v3) e schema PostgreSQL gerado do canônico, com migração versionada, manifesto de checksums e instalador transacional.
- Ferramenta de transferência SQLite → PostgreSQL com simulação padrão, reconciliação e recusas seguras.
- Busca sem diferenciar maiúsculas no PostgreSQL; travas de linha portáveis no caixa; compare-and-swap na licença; validação monetária ao centavo.
- Checkout do lojista (Pix/cartão conforme o provedor), idempotente, com preço do plano; estados PENDENTE, PAGO, CANCELADO, EXPIRADO e ESTORNADO; estorno devolve os dias concedidos; simulador do provedor só em ambiente simulado.
- Preço de referência do plano no painel.
- Health checks (`/api/health`, `/api/health/ready`), cabeçalhos de segurança, `.env.example` completo, guias de PostgreSQL e deploy.
- Correções da revisão: corpo do webhook lido com limite em fluxo.

## Capabilities

### New Capabilities

- `banco-postgresql`: instalação, transferência e integridade em PostgreSQL.
- `checkout-mensalidade`: pagamento da mensalidade pelo lojista.
- `prontidao-producao`: health checks e configuração mínima de produção.

## Impact

`prisma/`, `scripts/db/`, `src/lib/plataforma/cobranca/`, `src/lib/plataforma/licencas.ts`, rotas `/api/assinatura/*`, `/api/admin/planos/[id]`, `/api/health*`, rotas de caixa, `src/lib/validators.ts`, tela `/assinatura`, testes e documentação. Gestão de funcionários e recuperação de senha ficaram pendentes (tabela de tokens já criada).
