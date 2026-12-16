## Why

Para vender o PDV a outras lojas faltavam quatro coisas.

- O lojista não conseguia gerenciar os próprios funcionários.
- Ninguém recuperava uma senha esquecida sem acesso ao servidor.
- As assinaturas venciam sem aviso além da faixa na tela.
- O painel da plataforma dependia só de senha e carregava para sempre ao receber 403.

Também faltava uma Content-Security-Policy, e os limites de tentativas ficavam na memória de cada processo.

## What Changes

- **Funcionários:** tela e API para cadastrar, editar nome e cargo, bloquear, reativar, encerrar sessões e gerar links de senha.
  - Isolamento pela empresa da sessão e autorização no servidor.
  - Revogação imediata de sessões quando o acesso muda.
  - A empresa nunca fica sem um administrador ativo.
  - Auditoria de cada alteração.
- **Recuperação de senha:** convite (72 h), link gerado pelo administrador (24 h) e "Esqueci minha senha" (30 min).
  - Tokens aleatórios de uso único, guardados só como hash e entregues no fragmento da URL.
  - A resposta não revela se a conta existe.
  - E-mail por interface de provedor, com simulação local.
  - A troca de senha encerra as sessões anteriores.
- **Avisos de vencimento:** avisos internos de antecedência, do dia do vencimento e de atraso.
  - Uma chave única evita duplicar o aviso.
  - O administrador vai direto ao checkout.
  - A rotina `notificacoes:enviar` envia por e-mail quando houver provedor.
  - Antecedência e tolerância ficam configuráveis pelo super admin.
- **Segurança:**
  - TOTP obrigatório em produção para o super admin, com códigos de recuperação.
  - Painel sem carregamento infinito em 403.
  - Limites de tentativas no banco, compartilhados entre processos, e IP do cliente conforme os proxies confiáveis.
  - CSP com nonce por resposta, testada no navegador.
- **Schema v5** (SQLite 006 e PostgreSQL 0002): tabelas do segundo fator, dos avisos e da configuração, mais a finalidade do token de senha.
- **Planejamento:** valores operacionais em centavos inteiros passam para a v6 (`docs/plano-centavos-v6.md`), sem implementação nesta mudança.

## Capabilities

### New Capabilities

- `gestao-funcionarios`: administração dos acessos da loja pelo administrador.
- `recuperacao-senha`: convite, redefinição e troca da própria senha.
- `avisos-assinatura`: avisos de vencimento e regras de cobrança configuráveis.
- `seguranca-acesso`: segundo fator do painel, limites de tentativas, CSP e tratamento de falhas do painel.

## Impact

Áreas afetadas:

- Schema e migrações (SQLite 006, PostgreSQL 0002).
- Camada `src/lib/plataforma/`: `funcionarios`, `senha-tokens`, `notificacoes`, `configuracao`, `segundo-fator`, `limites`.
- `src/lib/email.ts`, `src/lib/ip-cliente.ts`, `src/lib/csp.ts`.
- `src/middleware.ts` e `src/lib/tenant-route.ts`.
- Rotas `/api/funcionarios/*`, `/api/conta/*`, `/api/auth/senha/*`, `/api/notificacoes/*`, `/api/admin/configuracoes`, `/api/admin/seguranca/*` e `/api/admin/auth/segundo-fator`.
- Telas Funcionários, Esqueci/Redefinir senha, Segurança e Regras de cobrança no painel; sino de avisos.
- Testes e documentação.

O layout raiz passa a ser dinâmico, porque o nonce exige renderização a cada pedido.
