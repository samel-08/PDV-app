## ADDED Requirements

### Requirement: Somente o administrador gerencia os acessos da própria empresa
As rotas `/api/funcionarios/*` MUST aceitar apenas o cargo ADMINISTRADOR e MUST agir somente sobre vínculos da empresa da sessão; ids de outra empresa MUST resultar em 404, sem revelar a existência do registro.

#### Scenario: Gerente tenta listar funcionários
- **WHEN** um GERENTE chama `GET /api/funcionarios`
- **THEN** o servidor responde 403 e nada é listado

#### Scenario: Administrador usa o id de um vínculo de outra empresa
- **WHEN** o administrador da empresa A envia `PATCH /api/funcionarios/<vínculo da empresa B>`
- **THEN** o servidor responde 404 e o vínculo de B não muda

### Requirement: A empresa nunca fica sem administrador ativo
Rebaixar ou bloquear um administrador MUST ser recusado (409 `ULTIMO_ADMINISTRADOR`) quando não restar outro administrador ativo, inclusive sob requisições simultâneas. Ninguém MUST alterar o próprio cargo nem se bloquear (409 `PROPRIO_ACESSO`).

#### Scenario: Dois administradores se rebaixam ao mesmo tempo
- **WHEN** duas requisições simultâneas rebaixam os dois únicos administradores
- **THEN** no máximo uma é aceita e a empresa mantém um administrador ativo

### Requirement: Mudança de acesso encerra sessões imediatamente
Mudança de cargo, bloqueio e "encerrar sessões" MUST revogar as sessões do funcionário naquela empresa; a requisição seguinte com o cookie antigo MUST receber 401. Toda alteração MUST gravar auditoria com o estado anterior e o novo.

#### Scenario: Caixa bloqueado com a tela aberta
- **WHEN** o administrador bloqueia um CAIXA que está com sessão ativa
- **THEN** a próxima requisição do CAIXA recebe 401 e a auditoria registra FUNCIONARIO_BLOQUEADO

### Requirement: Cadastro por convite
O cadastro MUST NOT definir senha conhecida pelo administrador: MUST emitir um convite de uso único (72 horas) para a própria pessoa criar a senha. Login já existente MUST ser recusado com 409 `LOGIN_EM_USO`.

#### Scenario: Funcionário aceita o convite
- **WHEN** o funcionário abre o link do convite e define uma senha válida
- **THEN** ele entra com a nova senha e o link deixa de valer
