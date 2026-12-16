## Decisões

1. **Fachadas estreitas e contrato estático.** As rotas usam a camada da plataforma só por fachadas, sempre com o `empresaId` da sessão:
   - `/api/funcionarios/*`: `tenantRoute(req, ADMINS)` e fachada `funcionarios`.
   - `/api/conta/*`: qualquer cargo, mesma fachada.
   - `/api/notificacoes/*`: `MANAGERS` e fachada `notificacoes-lojista`.

   O contrato fica em `tests/operational/scope.test.ts`, que também cobre os auxiliares ao lado das rotas e as duas etapas do login do painel. Essas duas etapas não usam `adminRoute`, mas conferem a origem da requisição.
2. **Concorrência portável.** Toda proteção usa atualização condicional ou chave única, sem SQL específica de provedor, e vale igual no SQLite e no PostgreSQL READ COMMITTED.

   | Proteção | Como |
   | --- | --- |
   | Último administrador | Trava na linha da empresa e reconferência do autor na transação |
   | Token de senha | Consumo condicional (`usadoEm` nulo e não expirado) |
   | Código TOTP | `ultimoPasso` menor que o passo aceito |
   | Código de recuperação | `usadoEm` nulo |
   | Avisos | Chave única `(empresaId, chave)` |
   | Envio de e-mail | Reserva condicional da tentativa |
   | Janela de tentativas | Comparação de `janelaEm` |
3. **Tokens de senha.**
   - 256 bits aleatórios; o banco guarda só o SHA-256.
   - O link usa o fragmento (`#token=`), que não chega a logs nem a proxies.
   - Emitir um token apaga os anteriores do usuário.
   - O super admin é excluído: a conta dele só é recuperada pelo terminal.
4. **Sem enumeração.**
   - "Esqueci minha senha" sempre responde 202 genérico, com tempo mínimo de 400 ms.
   - O e-mail sai depois da resposta (`after()`).
   - A elegibilidade é conferida em silêncio.
5. **Convite em vez de senha definida pelo administrador.** O cadastro grava o hash de um segredo aleatório descartado e emite um convite. O administrador nunca conhece a senha do funcionário.
6. **E-mail desacoplado.**
   - A interface `ProvedorEmail` tem só o provedor simulado, que é recusado em produção.
   - Sem provedor, os links são entregues pela tela do administrador.
   - `APP_ORIGIN` é obrigatório em produção para gerar links.
7. **Avisos calculados em dias civis de São Paulo.**
   - A regra é pura (`avisoDeVencimento`), e a chave inclui o dia do vencimento.
   - Uma renovação gera um novo ciclo e marca como lidos os avisos do período anterior.
   - A configuração no banco prevalece sobre o ambiente, com cache de 30 s por processo; a renovação lê sem cache.
8. **TOTP.**
   - RFC 6238 com SHA-1, 6 dígitos, passo de 30 s e janela de ±1 passo.
   - Segredo cifrado com AES-256-GCM; a chave vem de `PDV_CHAVE_DADOS` por HKDF, e o id do usuário entra como dado associado.
   - Códigos de recuperação guardados como HMAC-SHA256.
   - A etapa intermediária usa um JWT de 5 minutos com audiência própria e cookie restrito a `/api/admin/auth`.
   - Obrigatório por padrão em produção. Antes da ativação, as APIs respondem 403 `SEGUNDO_FATOR_PENDENTE`, exceto as de sessão e as de segurança.
9. **Limites de tentativas no banco** (`LoginThrottle`), com janelas fixas por chave `sha256(escopo, valor)` e regras centralizadas em `LIMITES`. Para o IP vale o N-ésimo endereço da direita de `X-Forwarded-For` (N = `PDV_PROXIES_CONFIAVEIS`), porque o Next mantém o cabeçalho enviado pelo cliente.
10. **CSP com nonce.**
    - O middleware gera o nonce e o põe na resposta e na requisição; o Next lê o nonce do cabeçalho da requisição.
    - `script-src 'self' 'nonce-…' 'strict-dynamic'`, com `'unsafe-inline'` apenas em `style-src`, porque com nonce ali o navegador ignoraria `'unsafe-inline'` e os atributos `style` seriam bloqueados.
    - As páginas passam de estáticas a dinâmicas. É um custo aceito: são telas leves e com poucos usuários por instância.
    - `PDV_CSP=relatorio` permite homologar mudanças sem bloquear.

## Riscos e limitações

- O login é global. Ao cadastrar um funcionário, o administrador de uma loja descobre que o login já existe em outra (409 `LOGIN_EM_USO`). Tratar isso exige logins por empresa e fica fora do escopo.
- O envio de e-mail repete o aviso a todos os destinatários se um deles falhar, até 5 tentativas.
- A configuração leva até 30 s para valer nos outros processos.
- Não há provedor de e-mail real nem QR code no cadastro do TOTP.
- `PDV_CHAVE_DADOS` não tem rotação: trocar a chave exige redefinir as contas do painel pelo terminal.
- A CSP permite estilos inline. Uma política só com hashes de estilo exigiria remover os atributos `style` do React e dos gráficos.
- A migração para centavos inteiros não foi iniciada: começá-la sem terminar e validar seria mais arriscado que o estado atual (plano em `docs/plano-centavos-v6.md`).
