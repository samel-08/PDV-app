## ADDED Requirements

### Requirement: Cadastro sem revelar outras empresas
O cadastro de funcionários MUST NOT indicar que um login existe em outra empresa, nem que uma conta acessa outra empresa.

#### Scenario: Mesmo usuário em duas lojas
- **WHEN** duas lojas cadastram o usuário `maria`
- **THEN** as duas concluem, cada uma com o próprio código no login

#### Scenario: Sondagem por e-mail
- **WHEN** o administrador tenta cadastrar um e-mail existente em outra loja e um inexistente
- **THEN** as duas respostas são idênticas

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
