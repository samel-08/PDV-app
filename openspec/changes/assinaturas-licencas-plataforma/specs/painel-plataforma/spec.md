## ADDED Requirements

### Requirement: Acesso exclusivo de SUPER_ADMIN
As rotas `/admin` e `/api/admin` MUST exigir sessão própria do painel, com usuário ativo e `roleGlobal = SUPER_ADMIN` conferidos no banco a cada requisição.

#### Scenario: Usuário de loja chama a API do painel
- **WHEN** um administrador de loja chama `/api/admin/empresas` com seu cookie ou com o token operacional no cookie do painel
- **THEN** a resposta é 401 e nenhum dado é exposto

#### Scenario: Papel removido
- **WHEN** o `roleGlobal` do usuário é removido durante a sessão
- **THEN** a próxima requisição ao painel é recusada com 403

### Requirement: Ações administrativas auditadas
Criar empresa ou plano e atribuir, renovar, suspender, reativar ou cancelar licença MUST gravar `AuditLog` na mesma transação, sem senhas ou segredos.

#### Scenario: Suspensão
- **WHEN** o super admin suspende uma licença com motivo
- **THEN** o status muda para SUSPENSA e existe registro `LICENCA_SUSPENSA` com autor e motivo
