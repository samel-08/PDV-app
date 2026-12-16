## ADDED Requirements

### Requirement: Segundo fator TOTP para o super admin
O painel MUST suportar TOTP (RFC 6238) com segredo cifrado (AES-256-GCM, chave de `PDV_CHAVE_DADOS`) e 10 códigos de recuperação de uso único guardados como HMAC. Com o segundo fator ativo, a senha MUST NOT abrir sessão: MUST emitir uma etapa intermediária de 5 minutos, concluída por código do aplicativo (cada passo uma única vez) ou de recuperação. Em produção o segundo fator MUST ser obrigatório: até ativar, as APIs do painel MUST responder 403 `SEGUNDO_FATOR_PENDENTE`, exceto sessão e segurança.

#### Scenario: Código reutilizado
- **WHEN** o mesmo código TOTP aceito é enviado de novo
- **THEN** o servidor responde 401 `CODIGO_INVALIDO`

#### Scenario: Força bruta no segundo fator
- **WHEN** a sexta tentativa em 15 minutos chega para a mesma conta
- **THEN** o servidor responde 429 mesmo com um código correto

### Requirement: Painel não carrega para sempre
Ao receber 403, erro de rede ou de servidor, a interface do painel MUST mostrar o motivo com as ações "Tentar novamente" e "Entrar com outra conta"; com o segundo fator obrigatório pendente, MUST levar à tela de segurança.

#### Scenario: Segundo fator pendente
- **WHEN** um super admin sem segundo fator entra em produção
- **THEN** o painel abre a tela Segurança em vez de ficar carregando

### Requirement: Limites de tentativas compartilhados
Login da loja e do painel, segundo fator, pedidos e uso de links de senha e troca de senha MUST ter limites guardados no banco (válidos entre processos), com `Retry-After`. O IP MUST ser lido de `X-Forwarded-For` conforme `PDV_PROXIES_CONFIAVEIS`, ignorando os endereços informados pelo cliente.

#### Scenario: Cliente forja X-Forwarded-For
- **WHEN** o cliente envia `X-Forwarded-For: 1.2.3.4` atrás de um proxy confiável
- **THEN** o limite por IP usa o endereço acrescentado pelo proxy

### Requirement: Content-Security-Policy compatível com a interface
Toda resposta MUST levar uma CSP com nonce novo por resposta em `script-src` (com `'strict-dynamic'`), `object-src 'none'`, `base-uri 'self'`, `form-action 'self'` e `frame-ancestors 'none'`; nonce enviado pelo cliente MUST ser ignorado. As telas principais MUST funcionar sem violações.

#### Scenario: Script injetado no HTML
- **WHEN** um `<script>` sem nonce ou um manipulador `onerror=` aparece no HTML
- **THEN** o navegador não o executa e a página continua funcionando
