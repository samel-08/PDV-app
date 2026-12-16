## 1. Auditoria

- [x] 1.1 Conferir branch, schema, autenticação, isolamento e testes de base.
- [x] 1.2 Corrigir checksum CRLF que impedia `db:init` e testes no Windows.

## 2. Licenças

- [x] 2.1 Regras puras de estado, aviso, tolerância e renovação, com testes.
- [x] 2.2 Restrição no `tenantRoute` com exceções explícitas.
- [x] 2.3 Faixa de aviso na interface e exportação CSV de vendas.

## 3. Painel da plataforma

- [x] 3.1 Migração v3 (`SessaoAdmin`) com atualização v2 → v3 e backup.
- [x] 3.2 Login, sessão revogável, `adminRoute` e middleware separados.
- [x] 3.3 Empresas, planos, ações de licença e auditoria.
- [x] 3.4 Telas `/admin`, `/admin/login` e `/admin/empresas/[id]`.

## 4. Cobrança

- [x] 4.1 Interface `ProvedorCobranca` e provedor `SIMULADO`.
- [x] 4.2 Webhook autenticado, idempotente e com renovação transacional.
- [ ] 4.3 Implementar Asaas ou Mercado Pago (escolha do provedor pendente).

## 5. Verificação

- [x] 5.1 `test:plataforma`, `test:operational`, `test:tenancy`, `test:pagamentos`, `test:indicadores`.
- [x] 5.2 TypeScript, lint e build.
- [x] 5.3 Spec de navegador do painel.
