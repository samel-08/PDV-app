## ADDED Requirements

### Requirement: Cadastro sem revelar outras empresas
O cadastro de funcionários MUST NOT indicar que um login existe em outra empresa, nem que uma conta acessa outra empresa.

#### Scenario: Mesmo usuário em duas lojas
- **WHEN** duas lojas cadastram o usuário `maria`
- **THEN** as duas concluem, cada uma com o próprio código no login

#### Scenario: Sondagem por e-mail
- **WHEN** o administrador tenta cadastrar um e-mail existente em outra loja e um inexistente
- **THEN** as duas respostas são idênticas

### Requirement: Gestão de funcionários sem sinais de outras empresas
Listas, ações, contagens e mensagens da gestão de funcionários MUST depender só de dados da empresa da sessão. Uma conta que também acessa outra empresa MUST responder igual a uma que não acessa, e nenhuma ação da loja MUST dar acesso a outra empresa.

#### Scenario: Conta com um ou com vários acessos
- **WHEN** o administrador lista, renomeia, muda o cargo, bloqueia, reativa, encerra sessões ou pede link de senha para duas contas idênticas na loja, uma delas com acesso a outra empresa
- **THEN** o status e o corpo das respostas são iguais, e o acesso na outra empresa não muda

#### Scenario: Link de senha de uma conta pessoal
- **WHEN** o administrador pede um link para um login que não foi criado pela loja
- **THEN** o link vai só para o e-mail da pessoa e não aparece na resposta; sem envio de e-mail, o pedido é recusado

#### Scenario: Administrador que perde o acesso
- **WHEN** um administrador que guardou links de outros funcionários é bloqueado ou rebaixado
- **THEN** esses links deixam de valer

#### Scenario: Link antigo de conta pessoal
- **WHEN** alguém usa um link que uma versão anterior mostrou ao administrador, para um login que não é da loja
- **THEN** o link é recusado e a senha não muda

#### Scenario: Entrada com mais de um acesso ativo
- **WHEN** uma conta com acesso ativo a duas empresas tenta entrar
- **THEN** a resposta é igual à de uma senha errada, e o motivo fica só no registro do servidor

#### Scenario: Pedido público de senha
- **WHEN** alguém pede a redefinição de um login existente ou inexistente
- **THEN** o status, o corpo e o tempo da resposta não dependem de a conta existir

#### Scenario: Login da loja com vínculo em outra empresa
- **WHEN** a senha de um login criado pela loja é definida por um link dela
- **THEN** esse login abre só essa loja

### Requirement: Links e sessões sob concorrência
Cada pessoa MUST ter no máximo um link de senha válido, e uma troca de senha MUST encerrar todas as sessões, mesmo com emissões, logins e bloqueios simultâneos.

#### Scenario: Duas emissões ao mesmo tempo
- **WHEN** o terminal e "Esqueci minha senha" emitem um link para a mesma pessoa no mesmo instante
- **THEN** só um dos links vale

#### Scenario: Login com a senha antiga durante a redefinição
- **WHEN** a senha é redefinida depois que um login conferiu a senha antiga e antes de ele abrir a sessão
- **THEN** o login é recusado como senha errada, e nenhuma sessão fica aberta

#### Scenario: Login durante um bloqueio
- **WHEN** a loja bloqueia a pessoa depois que o login conferiu a senha e antes de ele abrir a sessão
- **THEN** o login é recusado, e nenhuma sessão volta a valer na reativação

### Requirement: Recuperação emergencial pela plataforma
O terminal MUST emitir só um link de uso único, depois de conferida a conta, e MUST registrar responsável e motivo. MUST NOT criar conta, empresa ou vínculo, nem mudar nome, cargo ou bloqueio.

#### Scenario: Login ou conta errados
- **WHEN** o login não existe ou o código informado é de outra conta
- **THEN** o comando recusa e nada muda no banco

#### Scenario: Redefinição pelo provisionamento
- **WHEN** `account:create` roda em modo de redefinição com login inexistente, sem cargo ou com cargo diferente do atual
- **THEN** o comando recusa, sem criar empresa ou conta e sem promover ninguém

### Requirement: Envio individual de avisos
Cada destinatário MUST ter controle próprio de envio, e quem já recebeu MUST NOT receber de novo quando outro falha.

#### Scenario: Falha parcial
- **WHEN** um de dois destinatários falha
- **THEN** a próxima rodada envia só para ele

### Requirement: QR Code local
O cadastro do autenticador MUST mostrar um QR Code gerado sem serviço externo, mantendo a chave digitável.

#### Scenario: Cadastro no painel
- **WHEN** o super admin inicia o cadastro
- **THEN** a tela mostra o QR Code e a chave

### Requirement: Regras de cobrança iguais em todos os processos
Antecedência e tolerância salvas no painel MUST valer em todos os processos na consulta seguinte.

#### Scenario: Alteração em outra instância
- **WHEN** outra instância salva a tolerância
- **THEN** este processo aplica o valor novo na próxima leitura
