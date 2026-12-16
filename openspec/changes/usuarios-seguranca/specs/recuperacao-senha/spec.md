## ADDED Requirements

### Requirement: Tokens de senha seguros, temporários e de uso único
Tokens de redefinição e convite MUST ter 256 bits aleatórios, MUST ser guardados apenas como hash SHA-256, MUST expirar (30 minutos por pedido, 24 horas por link do administrador, 72 horas por convite) e MUST valer uma única vez, inclusive sob uso simultâneo. O link MUST levar o token no fragmento da URL.

#### Scenario: Mesmo link usado duas vezes ao mesmo tempo
- **WHEN** duas requisições usam o mesmo token simultaneamente
- **THEN** só uma redefine a senha; a outra recebe 410 `LINK_INVALIDO`

### Requirement: Pedido de redefinição sem enumeração de contas
`POST /api/auth/senha/solicitar` MUST responder sempre 202 com a mesma mensagem e tempo mínimo semelhante, exista a conta ou não, com limites por conta e por IP; o e-mail MUST ser enviado depois da resposta.

#### Scenario: Login inexistente
- **WHEN** alguém pede redefinição para um login que não existe
- **THEN** a resposta é idêntica à de uma conta existente e nenhum token é criado

### Requirement: Redefinição encerra sessões anteriores
Redefinir a senha por token ou alterar a própria senha MUST revogar as sessões anteriores (na alteração, exceto a atual), MUST invalidar tokens pendentes e MUST registrar auditoria. Senhas MUST ter de 12 a 256 caracteres e MUST NOT ser iguais ao login.

#### Scenario: Senha redefinida com outra sessão aberta
- **WHEN** o usuário redefine a senha pelo link enquanto outro navegador está logado
- **THEN** a sessão do outro navegador recebe 401 na requisição seguinte

### Requirement: E-mail por provedor configurável
O envio MUST passar pela interface `ProvedorEmail`. O provedor simulado MUST NOT funcionar em produção; sem provedor, nada é enviado e o administrador entrega os links gerados na tela Funcionários.

#### Scenario: Produção sem provedor
- **WHEN** `NODE_ENV=production` e `PDV_EMAIL_PROVEDOR=simulado`
- **THEN** nenhum provedor é usado e nenhum link é gravado em disco
