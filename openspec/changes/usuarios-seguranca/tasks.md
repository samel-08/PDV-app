## 1. Schema v5

- [x] 1.1 Tabelas do segundo fator, avisos e configuração; finalidade do token de senha.
- [x] 1.2 SQLite `006_seguranca_notificacoes.sql` (v2/v3/v4 → v5, com backup) e PostgreSQL `0002_v5.sql` (incremento sobre a v4).

## 2. Limites de tentativas

- [x] 2.1 Limites no banco, compartilhados entre processos (`LIMITES`), com reinício condicional da janela.
- [x] 2.2 IP do cliente pelos proxies confiáveis (`PDV_PROXIES_CONFIAVEIS`).
- [x] 2.3 Login da loja (conta e IP) e do painel com `Retry-After` real.

## 3. Funcionários

- [x] 3.1 Fachada `funcionarios`: listar, cadastrar com convite, editar, bloquear, reativar, encerrar sessões, gerar link.
- [x] 3.2 Último administrador, próprio acesso, conta compartilhada e bloqueio da plataforma.
- [x] 3.3 Revogação de sessões ao mudar cargo, bloquear ou trocar senha; auditoria.
- [x] 3.4 Rotas `/api/funcionarios/*` e `/api/conta/senha`; bloquear e encerrar sessões funcionam mesmo com a licença restrita.
- [x] 3.5 Tela Funcionários com carregamento, erro com nova tentativa e entrega de links.

## 4. Recuperação de senha

- [x] 4.1 Tokens de uso único em hash, link no fragmento da URL, consumo condicional.
- [x] 4.2 "Esqueci minha senha" sem enumeração, com e-mail depois da resposta; telas públicas.
- [x] 4.3 Provedor de e-mail simulado (fora de produção) e interface `ProvedorEmail`.
- [ ] 4.4 Provedor de e-mail real (SMTP, SES, Resend ou outro) com as credenciais do cliente.

## 5. Avisos de vencimento

- [x] 5.1 Regra pura (antecedência, dia do vencimento, atraso) em dias civis de São Paulo.
- [x] 5.2 Avisos sem duplicar, ciclo novo na renovação e "Pagar agora" para o administrador.
- [x] 5.3 Rotina `notificacoes:enviar` com tentativas limitadas.
- [x] 5.4 Regras de cobrança no painel (antecedência e tolerância), auditadas.
- [ ] 5.5 E-mail entregue por provedor real; cada destinatário registrado separadamente, para não repetir o aviso a quem já recebeu.

## 6. Segurança do painel

- [x] 6.1 TOTP com segredo cifrado e códigos de recuperação em HMAC; login em duas etapas.
- [x] 6.2 Obrigatório em produção; readiness exige `PDV_CHAVE_DADOS`.
- [x] 6.3 Painel mostra o motivo em 403, falha de rede ou de servidor, com nova tentativa.
- [x] 6.4 CSP com nonce por resposta, testada no navegador (produção e desenvolvimento).
- [ ] 6.5 QR code no cadastro do autenticador (biblioteca local, sem serviço externo).
- [ ] 6.6 Rotação de `PDV_CHAVE_DADOS` sem redefinir as contas.

## 7. Validação

- [x] 7.1 Testes de integração pelas rotas reais (funcionários, avisos, segundo fator) em SQLite.
- [x] 7.2 `test:postgres` em PostgreSQL 19 real e descartável (concorrência verdadeira).
- [x] 7.3 e2e: painel com verificação em duas etapas, CSP sem violações e scripts injetados bloqueados.
- [x] 7.4 TypeScript, lint e build.

## 8. Centavos inteiros (v6)

- [x] 8.1 Plano com escopo, regras de arredondamento, reconciliação, backup e rollback (`docs/plano-centavos-v6.md`).
- [ ] 8.2 Implementação e validação: não iniciada, por decisão registrada no plano.
