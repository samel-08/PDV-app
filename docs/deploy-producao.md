# Primeiro deploy comercial — guia e checklist

Nada aqui foi executado em produção: é o roteiro para quando houver hospedagem, domínio e
provedor de pagamento contratados. Nenhuma credencial real está no repositório.

## Arquitetura mínima recomendada

- 1 instância Node.js 22.12+ rodando `next start` (ou o build `standalone`) atrás de um proxy HTTPS
  (Nginx, Caddy ou o balanceador da hospedagem).
- PostgreSQL 15+ gerenciado, com backup automático e PITR, na mesma região.
- Variáveis de ambiente no cofre de segredos da hospedagem (não em arquivo versionado).

## Variáveis obrigatórias em produção

| Variável | Valor | Observação |
| --- | --- | --- |
| `NODE_ENV` | `production` | Ativa as verificações de prontidão de produção. |
| `DATABASE_URL` | `postgresql://...?...&sslmode=require&connection_limit=10` | Usuário próprio do app, sem superusuário. |
| `PDV_DB_PROVIDER` | `postgresql` | Garante o cliente Prisma certo no build. |
| `PDV_SESSION_SECRET` | 64 caracteres hex aleatórios | `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` |
| `APP_ORIGIN` | `https://seu-dominio` | Sem `/` final; base da proteção contra CSRF. |
| `PDV_COOKIE_SECURE` | `true` | Cookies só via HTTPS. |
| `PDV_PAGAMENTO_SIMULADO` | `false` | Obrigatório: o simulador libera licenças sem dinheiro real. |
| `PDV_LICENCA_OBRIGATORIA` | `true` (comercial) | Empresa sem licença fica só em consulta. |
| `PDV_LICENCA_AVISO_DIAS` / `PDV_LICENCA_TOLERANCIA_DIAS` | ex.: `5` / `3` | Política comercial. |

Não defina em produção: `ADMIN_PASSWORD`/`ACCOUNT_PASSWORD` (use só durante o provisionamento e
remova), `PDV_PAGAMENTO_SIMULADO_SEGREDO`, `PDV_TEST_POSTGRES_URL`.

## Passo a passo

1. `npm ci` com `PDV_DB_PROVIDER=postgresql` (o `postinstall` gera o cliente PostgreSQL).
2. `npm run db:init` (instala o schema v4 no banco vazio). Para trazer uma loja existente em SQLite,
   siga a transferência em [postgresql-producao.md](postgresql-producao.md).
3. `npm run admin:create` com `ADMIN_NAME/ADMIN_LOGIN/ADMIN_PASSWORD` temporários; depois remova a senha do ambiente.
4. `npm run build` e inicie com `npm run start` (ou o servidor `standalone`).
5. Configure o proxy: HTTPS, redirecionamento HTTP→HTTPS, `Strict-Transport-Security: max-age=31536000; includeSubDomains`,
   limite de corpo (ex.: 1 MB) e repasse de `X-Forwarded-For`/`X-Forwarded-Proto`.
6. Health checks do orquestrador: liveness `GET /api/health`; readiness `GET /api/health/ready`
   (200 só com banco acessível, schema v4 e configuração de produção válida; 503 caso contrário,
   sem detalhes sensíveis).
7. No painel `/admin`: crie os planos com duração e mensalidade (centavos), cadastre as empresas e
   atribua licenças.
8. Teste ponta a ponta em homologação com o mesmo build: login, venda, fechamento de caixa,
   exportação, restrição por vencimento e checkout (no sandbox do provedor escolhido).

## Checklist antes de abrir para clientes

- [ ] Provedor de pagamento escolhido e contratado; adaptador `ProvedorCobranca` implementado e
      testado no **sandbox** dele (webhook assinado, Pix e cartão em página hospedada).
- [ ] `PDV_PAGAMENTO_SIMULADO=false` e readiness 200.
- [ ] `npm run test:postgres` executado contra um PostgreSQL real de homologação (concorrência real).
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
- Rotas novas com exceção explícita e testada: `/api/assinatura/*` (só ADMINISTRADOR, só pela fachada
  `assinatura-lojista`), `/api/health*` (públicas, sem dados de empresa), webhooks (assinatura do provedor).
- Webhook lê o corpo em fluxo com limite de 64 KiB mesmo sem `Content-Length`.
- Cabeçalhos: `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`,
  `Permissions-Policy`, `Cross-Origin-Opener-Policy`; sem `X-Powered-By`.
- Pendências: Content-Security-Policy com nonce, limitação de taxa por IP no proxy e alertas de
  segurança para tentativas repetidas de login no painel.
