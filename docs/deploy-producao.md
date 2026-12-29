# Primeiro deploy comercial — guia e checklist

Nada aqui foi executado em produção: é o roteiro para quando houver hospedagem, domínio e
provedor de pagamento contratados. Nenhuma credencial real está no repositório.

## Arquitetura mínima recomendada

- 1 instância Node.js 22.12+ rodando `next start` (ou o build `standalone`) atrás de um proxy HTTPS
  (Nginx, Caddy ou o balanceador da hospedagem).
- PostgreSQL 15+ gerenciado, com backup automático e PITR, na mesma região.
- Variáveis de ambiente no cofre de segredos da hospedagem (não em arquivo versionado). Os comandos
  `npm run` de banco e contas leem um arquivo `.env` e falham sem ele. Com as variáveis já no
  ambiente, rode o script direto, por exemplo `node --import tsx scripts/database.ts init`.

## Variáveis obrigatórias em produção

| Variável | Valor | Observação |
| --- | --- | --- |
| `NODE_ENV` | `production` | Ativa as verificações de prontidão de produção. |
| `DATABASE_URL` | `postgresql://...?...&sslmode=require&connection_limit=10` | Usuário próprio do app, sem superusuário. |
| `PDV_DB_PROVIDER` | `postgresql` | Garante o cliente Prisma certo no build. |
| `PDV_SESSION_SECRET` | 64 caracteres hex aleatórios | `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` |
| `APP_ORIGIN` | `https://seu-dominio` | Sem `/` final; base da proteção contra CSRF e dos links de convite, senha e pagamento. Sem ele, nenhum link é gerado. |
| `PDV_CHAVE_DADOS` | 64 caracteres hex aleatórios, **diferentes** da chave de sessão | Cifra a verificação em duas etapas do painel. Guarde no cofre e no plano de backup: perdê-la exige redefinir pelo terminal cada conta do painel. O readiness falha sem ela. |
| `PDV_PROXIES_CONFIAVEIS` | `1` (um proxy na frente) | Quantos proxies acrescentam o IP em `X-Forwarded-For`. Valor errado para mais permite forjar o IP nos limites de tentativas. |
| `PDV_COOKIE_SECURE` | `true` | Cookies só via HTTPS. |
| `TZ` | `America/Sao_Paulo` | O painel e o histórico de vendas separam os dias pelo fuso do servidor. Em UTC, a venda das 21h cai no dia seguinte. |
| `PDV_PAGAMENTO_SIMULADO` | `false` | Obrigatório: o simulador libera licenças sem dinheiro real. |
| `PDV_LICENCA_OBRIGATORIA` | `true` (comercial) | Empresa sem licença fica só em consulta. |
| `PDV_LICENCA_AVISO_DIAS` / `PDV_LICENCA_TOLERANCIA_DIAS` | ex.: `5` / `3` | Valores iniciais, iguais em todas as instâncias; depois o super admin ajusta em **Regras de cobrança** no painel. |

Opcionais: `PDV_ADMIN_2FA_OBRIGATORIO` (vazio = obrigatória em produção; `false` só com
justificativa), `PDV_CSP` (`ativa` por padrão; `relatorio` para homologar mudanças sem bloquear) e
`PDV_EMAIL_PROVEDOR` (nenhum provedor real nesta versão; o `simulado` não funciona em produção).

Não defina em produção: `ADMIN_PASSWORD`/`ACCOUNT_PASSWORD` (use só durante o provisionamento e
remova), `PDV_PAGAMENTO_SIMULADO_SEGREDO`, `PDV_TEST_POSTGRES_URL`.

## Passo a passo

1. `npm ci --include=dev` com `PDV_DB_PROVIDER=postgresql` (o `postinstall` gera o cliente PostgreSQL).
   Sem `--include=dev`, `NODE_ENV=production` deixa de fora o `prisma` e o `tsx`, usados nos próximos passos.
2. `npm run db:init` (instala o schema v6 no banco vazio ou atualiza um v4 ou v5; antes, faça `pg_dump` e siga [a atualização para a v6](plano-centavos-v6.md#como-atualizar)). Para trazer uma loja existente em SQLite,
   siga a transferência em [postgresql-producao.md](postgresql-producao.md).
3. `npm run admin:create` com `ADMIN_NAME/ADMIN_LOGIN/ADMIN_PASSWORD` temporários; depois remova a senha do ambiente.
   No primeiro acesso ao `/admin`, cadastre o aplicativo autenticador e guarde os 10 códigos de
   recuperação fora do celular. Sem o aparelho e sem códigos, a conta só volta pelo terminal
   (`ADMIN_RESET_EXISTING=true npm run admin:create`, que também remove a verificação, recusa login
   inexistente e fica na auditoria).
4. `npm run build` e inicie com `npm run start` (ou o servidor `standalone`).
5. Configure o proxy: HTTPS, redirecionamento HTTP→HTTPS, `Strict-Transport-Security: max-age=31536000; includeSubDomains`,
   limite de corpo (ex.: 1 MB, mas 11 MB em `/api/produtos/importar-*`, que recebe planilhas de até 10 MB) e repasse de `X-Forwarded-For`/`X-Forwarded-Proto`.
6. Health checks do orquestrador: liveness `GET /api/health`; readiness `GET /api/health/ready`
   (200 só com banco acessível, schema v6 e configuração de produção válida; 503 caso contrário,
   sem detalhes sensíveis).
7. Agende os avisos de vencimento: `npm run notificacoes:enviar` a cada hora (cron ou agendador da
   hospedagem). Ele gera os avisos internos de todas as empresas e, quando houver provedor de
   e-mail, envia as mensagens pendentes, sem duplicar. Os avisos internos também são gerados
   quando a loja abre a tela, então o agendamento é necessário só para o e-mail.
8. No painel `/admin`: crie os planos com duração e mensalidade (centavos), cadastre as empresas e
   atribua licenças.
9. Teste ponta a ponta em homologação com o mesmo build: login, venda, fechamento de caixa,
   exportação, restrição por vencimento e checkout (no sandbox do provedor escolhido).

## Checklist antes de abrir para clientes

- [ ] Provedor de pagamento escolhido e contratado; ajustes obrigatórios e
      roteiro de sandbox de [integracoes-externas.md](integracoes-externas.md) concluídos.
- [ ] `PDV_PAGAMENTO_SIMULADO=false` e readiness 200.
- [ ] Verificação em duas etapas cadastrada em todas as contas do painel; `PDV_CHAVE_DADOS` no cofre e no backup.
- [ ] Provedor de e-mail transacional integrado (sem ele, a loja entrega os convites e links dos logins dela, e as contas da plataforma dependem do [terminal](recuperacao-de-acesso.md)).
- [ ] `npm run test:postgres` executado contra um PostgreSQL real de homologação (concorrência real).
- [ ] Atualização para a v6 ensaiada com uma cópia da base do cliente.
- [ ] Backup automático ativo e uma restauração testada.
- [ ] Monitoramento de erros e alertas de readiness configurados.
- [ ] Termos de uso, política de privacidade (LGPD) e política de cancelamento publicados.
- [ ] Emissão fiscal da mensalidade (NFS-e) definida com a contabilidade — fora do escopo do código atual.

## Backup e restauração

- PostgreSQL: ver [postgresql-producao.md](postgresql-producao.md#backup-e-restauração-postgresql).
- SQLite (demonstração ou instalação local de uma loja): com o app parado, copie o arquivo `.db`; com o
  app rodando use `sqlite3 banco.db "VACUUM INTO 'backup-AAAAMMDD.db'"`. As atualizações de schema
  (`npm run db:init`) já criam um backup automático antes de alterar o banco. Restaurar = parar o app
  e substituir o arquivo pelo backup.

## Proteções revisadas nesta versão

- Todas as rotas de empresa passam por `tenantRoute` (sessão, cargo, licença, Origin, isolamento) e
  as do painel por `adminRoute`; contrato estático em `tests/operational/scope.test.ts`.
- Rotas novas com exceção explícita e testada: `/api/assinatura/*` e `/api/funcionarios/*` (só
  ADMINISTRADOR, só pelas fachadas `assinatura-lojista` e `funcionarios`), `/api/notificacoes/*`
  (administrador e gerente), `/api/conta/*` (a própria conta), `/api/health*` (públicas, sem dados de
  empresa), webhooks (assinatura do provedor) e as duas etapas do login do painel (conferem a origem).
- Webhook lê o corpo em fluxo com limite de 64 KiB mesmo sem `Content-Length`.
- Cabeçalhos: `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`,
  `Permissions-Policy`, `Cross-Origin-Opener-Policy`; sem `X-Powered-By`.
- Content-Security-Policy com nonce por resposta (middleware): scripts injetados não executam; testada
  no navegador em todas as telas principais.
- Limites de tentativas no banco, compartilhados entre processos (login, painel, segundo fator,
  redefinição de senha), com IP do cliente lido conforme `PDV_PROXIES_CONFIAVEIS`.
- Pendências: limitação de taxa também no proxy, alertas para tentativas repetidas de login no
  painel e a [rotação de `PDV_CHAVE_DADOS`](rotacao-chaves.md), planejada e não implementada.
