## 1. Revisão da entrega anterior

- [x] 1.1 Conferir licenças, painel e cobrança; suítes de base verdes.
- [x] 1.2 Webhook: leitura do corpo com limite em fluxo (sem depender de Content-Length).
- [x] 1.3 Checkout liberado na restrição de licença por lista explícita (fail-closed mantido).

## 2. PostgreSQL

- [x] 2.1 Schema v4 e migração SQLite 005 (atualização v2/v3 → v4 com backup), testes.
- [x] 2.2 Schema PostgreSQL gerado, migração 0001_v4 com índice parcial, manifesto e instalador.
- [x] 2.3 Geração do cliente por provedor; demo sempre SQLite; `db:init` com despacho por URL.
- [x] 2.4 Busca sem diferenciar maiúsculas; travas no caixa; CAS na licença; validação monetária.
- [x] 2.5 Transferência SQLite → PostgreSQL com simulação e reconciliação; testes.
- [x] 2.6 `test:postgres` (integração da plataforma + transferência) em servidor local.
- [x] 2.7 Repetir `test:postgres` em PostgreSQL real (concorrência verdadeira): feito em `usuarios-seguranca`, em PostgreSQL 19 local e descartável.
- [ ] 2.8 Campos monetários operacionais em centavos inteiros: passou para a v6 (a v5 foi usada por `usuarios-seguranca`); plano em `docs/plano-centavos-v6.md`.

## 3. Pagamentos

- [x] 3.1 Contrato do provedor com métodos (Pix/cartão), checkout hospedado e Pix copia e cola.
- [x] 3.2 Estados PENDENTE/PAGO/CANCELADO/EXPIRADO/ESTORNADO com transições atômicas e estorno dos dias.
- [x] 3.3 Checkout do lojista idempotente com preço do plano; tela Assinatura com acompanhamento.
- [x] 3.4 Simulador do provedor (lojista e painel) pelo mesmo caminho do webhook.
- [x] 3.5 Preço do plano no painel, auditado.
- [ ] 3.6 Adaptador de provedor real testado no sandbox.

## 4. Usuários

- [x] 4.1 Tabela `TokenRedefinicaoSenha` (hash, expiração, uso único) no schema v4.
- [x] 4.2 Gestão de funcionários (criar, cargo, bloquear, revogar sessões) pela interface: feito em `usuarios-seguranca`.
- [x] 4.3 Fluxo de redefinição de senha: feito em `usuarios-seguranca`.

## 5. Produção

- [x] 5.1 Health checks, cabeçalhos de segurança, `.env.example`, guias de PostgreSQL e deploy.
- [x] 5.2 Testes, lint, TypeScript, build e e2e.
