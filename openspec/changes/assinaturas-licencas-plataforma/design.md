## Context

A base multiempresa (SQLite, `tenantRoute`, cliente Prisma com escopo obrigatório) já existia, assim como os modelos de fundação SaaS sem uso. O instalador confere checksums do schema e das migrações.

## Goals / Non-Goals

**Goals:** licença aplicada no backend; dados preservados durante a restrição; painel global inacessível às lojas; cobrança preparada para Asaas/Mercado Pago sem contratá-los.

**Non-Goals:** PostgreSQL; cobrança real; preço definitivo; cadastro público; agente de IA; filiais.

## Decisions

- **Reaproveitar `LicencaEmpresa`, sem novas colunas.** VENCIDA é derivada da data; o status gravado é ATIVA, SUSPENSA ou CANCELADA. Histórico de renovações vai para `AuditLog`. Alternativa rejeitada: tabela de períodos, adiada até existir cobrança real.
- **Configuração global por ambiente** (`PDV_LICENCA_AVISO_DIAS`, `PDV_LICENCA_TOLERANCIA_DIAS`, `PDV_LICENCA_OBRIGATORIA`). Por licença fica para quando houver negociação individual.
- **Empresa sem licença opera** por padrão, para não bloquear demonstração, testes e instalações atuais. SaaS liga `PDV_LICENCA_OBRIGATORIA=true`.
- **Restrição central e fail-closed**: o `tenantRoute` bloqueia toda escrita, com lista explícita de exceções (`/api/caixa/fechar`, `/api/auth/logout`). Uma rota nova já nasce bloqueada.
- **Renovação**: dentro da validade ou tolerância soma ao vencimento (mantém o aniversário); depois do bloqueio conta de hoje. Vencimento no fim do dia em São Paulo (UTC-3 fixo; Brasil sem horário de verão desde 2019).
- **Suspensão é administrativa**: pagamento renova datas, mas não remove suspensão; reativar não renova.
- **Painel separado**: tabela `SessaoAdmin` (migração v3) porque `SessaoUsuario` exige vínculo com empresa. JWT com audiência `pdv-plataforma`, cookie `SameSite=Strict`, papel relido do banco a cada requisição. Contas de loja nunca são promovidas.
- **Cobrança**: chamada ao provedor fora da transação; webhook idempotente por `(provider, eventId)` e por cobrança já paga; valor conferido; renovação e auditoria na mesma transação.

## Risks / Trade-offs

- SQLite serializa escritas; concorrência real só será validada em PostgreSQL.
- `x-forwarded-for` só é confiável atrás de proxy; usado apenas na auditoria.
- Evento de webhook sem cobrança correspondente fica registrado com erro e não é reprocessado automaticamente.
