# PostgreSQL em produção

Estado em 28/12/2026, schema v6. A demonstração e o
desenvolvimento local continuam em SQLite; produção comercial deve usar PostgreSQL.

## Como o projeto escolhe o banco

| Item | SQLite (demo/local) | PostgreSQL (produção) |
| --- | --- | --- |
| Schema Prisma | `prisma/schema.prisma` (canônico) | `prisma/postgresql/schema.prisma` (gerado) |
| Migrações | `prisma/operational-migrations/` (v2 a v6, incrementais) | `prisma/postgresql/migrations/` (`0001_v4.sql` a `0004_v6_envios.sql`) |
| Instalador | `scripts/db/migrate.ts` | `scripts/db/postgres.ts` |
| Marcador de versão | `_PdvSchema` (versão 6) | `_PdvSchema` (versão 6, `provedor = postgresql`) |

- Há **uma única fonte de verdade**: altere só `prisma/schema.prisma`. `npm run db:schema:postgres`
  gera o schema PostgreSQL e confere o manifesto de checksums.
- O cliente Prisma é gerado para um provedor por vez. `npm run db:generate` (também usado por
  `postinstall` e `build`) escolhe pelo `PDV_DB_PROVIDER` ou, na falta dele, pelo protocolo da
  `DATABASE_URL`. `npm run demo:*` força SQLite.
- `npm run db:init` detecta o provedor: em PostgreSQL instala o schema atual (v6) **somente em um schema
  vazio** (ou aplica os incrementos publicados a um banco já marcado, como v4 ou v5 → v6, depois do
  `pg_dump`), dentro de uma transação, com advisory lock contra instaladores concorrentes; se já estiver
  instalado responde `current`; se houver tabelas sem marcador, recusa sem alterar nada.

## Incompatibilidades tratadas

| Tema | SQLite | PostgreSQL | Tratamento |
| --- | --- | --- | --- |
| Datas | `INTEGER` (ms) gravado pelo Prisma; linhas legadas podem estar em `TEXT` | `TIMESTAMP(3)` | Transferência converte ms e texto (`AAAA-MM-DD HH:MM:SS` = UTC). |
| Booleanos | `0/1` | `BOOLEAN` | Conversão na transferência. |
| `Decimal` | `REAL` | `DECIMAL(12,2)` (`CobrancaLicenca.valor`) | Valor exato no PostgreSQL; arredondado a 2 casas na transferência. |
| Busca `contains` | `LIKE` sem diferenciar maiúsculas (ASCII) | diferencia maiúsculas | `contemTexto()` (`src/lib/db-provedor.ts`) usa `mode: "insensitive"` no PostgreSQL. |
| Índice parcial (um caixa aberto por empresa) | `CREATE UNIQUE INDEX ... WHERE` | idem | Incluído em `0001_v4.sql`. |
| Concorrência | escritas serializadas pelo arquivo | `READ COMMITTED`, transações paralelas | Travas de linha portáveis (abaixo). |
| SQL bruto | `PRAGMA`, `VACUUM INTO` | — | Restritos aos scripts SQLite; a aplicação não usa SQL bruto fora do health check. |

## Valores monetários

- **Mensalidade**: `Plano.valorCentavos` (inteiro) e `CobrancaLicenca.valor` (`DECIMAL(12,2)` no
  PostgreSQL); webhooks comparam em centavos inteiros.
- **Operação da loja** (produtos, vendas, caixa): colunas `*Centavos` (`INTEGER`), lidas pelo
  aplicativo. As colunas antigas (`DOUBLE PRECISION`) continuam gravadas até a v7, e gatilhos
  garantem que os dois formatos sejam iguais.
- A atualização v5 → v6 confere linhas e somas por empresa na mesma transação e trava as tabelas
  monetárias enquanto roda. Faça o `pg_dump` antes. Procedimento, bloqueios e volta para a v5:
  [plano-centavos-v6.md](plano-centavos-v6.md).

## Concorrência e integridade

Travas portáveis (funcionam igual em SQLite e PostgreSQL), sem SQL específico:

- **Caixa**: `travarCaixaAberto()` faz um `updateMany` condicional (`status = ABERTO`) no início de
  vendas, sangrias, reforços e fechamento. No PostgreSQL isso trava a linha: o fechamento soma as
  movimentações só depois das vendas em andamento, e uma venda que chega depois do fechamento falha
  com 409 em vez de entrar num caixa fechado.
- **Estoque**: `travarProduto()` trava a linha do produto, em ordem fixa de id, antes de ler o saldo.
  Vendas, ajustes e importações simultâneos não perdem movimentações. A exceção é a importação com
  a coluna de estoque mapeada, que substitui o saldo pelo do arquivo.
- **Contas**: `travarConta()` trava a linha da pessoa antes de mexer em links de senha e sessões. Só um
  link vale por vez, e um login com a senha antiga não abre sessão depois de uma redefinição.
- **Licença**: renovação e estorno usam compare-and-swap sobre `expiraEm`; a operação perdedora é
  desfeita (409/erro temporário) e o provedor reenvia o webhook.
- **Cobrança**: transições de status atômicas (`PENDENTE/EXPIRADO → PAGO`, `PAGO → ESTORNADO`):
  duas confirmações simultâneas renovam uma única vez. Idempotência por `(provider, eventId)`.
- **Integridade referencial**: as mesmas chaves estrangeiras compostas `(empresaId, id)` do SQLite,
  verificadas no PostgreSQL pela transferência e pelos testes.

## Transferência dos dados existentes (SQLite → PostgreSQL)

Ferramenta: `scripts/db/transferir-sqlite-postgres.ts` (`npm run db:transferir`). Procedimento:

1. Agende uma janela sem vendas; pare o aplicativo.
2. Faça backup do SQLite (copie o arquivo com o app parado ou `VACUUM INTO`).
3. Atualize o SQLite para a versão atual (v6): `npm run db:init` com a `DATABASE_URL` do SQLite (gera backup
   automático antes de atualizar).
4. Crie o banco PostgreSQL vazio e um usuário próprio do aplicativo.
5. Com `DATABASE_URL` apontando para o PostgreSQL: `npm run db:generate` e `npm run db:init`.
6. Simulação (padrão, não grava): `npm run db:transferir -- --origem caminho/banco.db`.
7. Leia o relatório (linhas por tabela, avisos). Então: `npm run db:transferir -- --origem caminho/banco.db --confirmar`.
8. Suba o aplicativo apontando para o PostgreSQL, confira `/api/health/ready`, faça login e confira
   vendas, caixa e licenças de uma empresa. Mantenha o SQLite original guardado.

Garantias: origem aberta somente leitura e conferida com `integrity_check` e `foreign_key_check`;
destino precisa estar vazio e na mesma versão do schema; tudo numa transação; reconciliação de contagens, somas
monetárias por empresa e sequência de vendas antes do commit. Sessões, tokens de redefinição e
controle de tentativas de login não são copiados (todos entram novamente).

## Testes

- `npm run test:postgres` com `PDV_TEST_POSTGRES_URL` apontando para um servidor **local**: roda a
  integração completa da plataforma (licenças, painel, cobranças, checkout, isolamento entre
  empresas) e a transferência, cada uma num schema descartável. O script recusa hosts não locais e
  sempre restaura o cliente SQLite no fim.
- Com `PDV_TEST_PG_BIN` (pasta com `pg_dump` e `pg_restore`), testa também backup e restauração.
- Validado em 28/12/2026 num PostgreSQL 17.6 local e descartável, com concorrência real.

## Backup e restauração (PostgreSQL)

- Backup lógico diário: `pg_dump --format=custom --no-owner --file=pdv-AAAAMMDD.dump "$DATABASE_URL_SEM_PARAMETROS_PRISMA"`.
- Restauração em banco novo e vazio: `pg_restore --no-owner --dbname=<url> pdv-AAAAMMDD.dump`, depois
  `/api/health/ready` deve responder 200 (schema v6).
- Teste a restauração periodicamente em homologação. Prefira também o backup gerenciado/PITR do
  provedor de banco.
