# PDV Comércio

PDV web para pequenos comércios, com Next.js, React, TypeScript, Prisma e SQLite. Interface em português e valores em reais.

## Estado atual

O sistema tem **usuários individuais vinculados a empresas**. Produtos, categorias, estoque, vendas, caixa, configurações, importações, relatórios e comprovantes usam a empresa da sessão autenticada. Dono e funcionários compartilham os dados da mesma loja, com permissões por cargo.

O primeiro escopo é **uma loja por empresa, um caixa aberto por empresa e um vínculo ativo de empresa por usuário**. Se uma conta tiver vários vínculos ativos, o login recusa a entrada, com a mensagem comum de acesso negado, sem escolher uma empresa silenciosamente; um login criado pela loja abre só a loja dele. Seleção de empresa, filiais e cadastro público ainda não estão disponíveis.

## Assinaturas e painel da plataforma

Cada empresa pode ter uma **licença** (plano, início e vencimento) administrada no painel **`/admin`**, exclusivo do administrador da plataforma (SUPER_ADMIN), com login, sessão e auditoria próprios. Lojistas e funcionários não acessam o painel, nem por chamada direta à API.

- **Aviso:** a loja vê uma faixa amarela 3 dias antes do vencimento e durante a tolerância (padrão 0 dia). Administrador e gerente recebem também **avisos internos** (sino no topo): antecedência, dia do vencimento e atraso, sem duplicar; o administrador vai direto ao pagamento por "Pagar agora". Antecedência e tolerância são definidas pelo super admin em **Regras de cobrança** no painel (valores iniciais em `PDV_LICENCA_AVISO_DIAS` e `PDV_LICENCA_TOLERANCIA_DIAS`). O envio por e-mail roda em `npm run notificacoes:enviar` (agendar no servidor, por exemplo a cada hora) e depende de um provedor de e-mail, ainda não integrado.
- **Restrição:** com licença vencida, suspensa ou cancelada, o servidor recusa vendas, cadastros, abertura de caixa e demais alterações. Consulta ao histórico, relatórios, **exportação CSV de vendas** e **fechamento do caixa** continuam disponíveis. Nenhum dado é apagado.
- **Empresas sem licença** continuam operando, para preservar instalações e a demonstração. Em operação SaaS, use `PDV_LICENCA_OBRIGATORIA=true`.
- **Cobrança:** o administrador da loja paga a mensalidade em **Assinatura** (`/assinatura`) por Pix ou cartão; o preço vem do plano definido no painel. Nesta versão o provedor é **simulado** (`PDV_PAGAMENTO_SIMULADO=true`): nenhum valor real é cobrado e a licença só muda pelo evento do provedor (webhook), nunca pela confirmação do navegador.

Para criar a conta do painel, atualize o banco (`npm run db:init`), preencha `ADMIN_NAME`, `ADMIN_LOGIN` e `ADMIN_PASSWORD` no `.env` e execute `npm run admin:create`. Em produção o painel exige **verificação em duas etapas** (aplicativo autenticador, com códigos de recuperação): no primeiro acesso ele abre direto a tela **Segurança** para o cadastro, que precisa de `PDV_CHAVE_DADOS` configurada. Detalhes, segurança e pendências: [assinaturas e plataforma](docs/assinaturas-e-plataforma.md).

A demonstração e o desenvolvimento usam SQLite; a produção comercial está preparada para **PostgreSQL** (migração versionada, instalador, transferência de dados e testes): veja [PostgreSQL em produção](docs/postgresql-producao.md) e o [guia do primeiro deploy](docs/deploy-producao.md). Hospedagem, provedor de pagamento real, emissão fiscal e operação sem internet com sincronização continuam etapas futuras. O comprovante é **não fiscal**. Pix e cartão são registrados manualmente como formas de pagamento, sem cobrança pelo provedor.

## Usuários e acesso

- **Funcionários** (`/funcionarios`, só administrador): cadastrar, editar nome e cargo (administrador, gerente, caixa), bloquear, reativar e encerrar sessões. Mudança de cargo, bloqueio e troca de senha encerram as sessões da pessoa na hora. A loja nunca fica sem um administrador ativo, ninguém altera o próprio acesso, e cada alteração vai para a auditoria.
- **Login por loja:** o administrador escolhe o usuário e o sistema acrescenta o código da loja (ex.: `maria.k3x9fa`). Assim o cadastro nunca revela logins de outras empresas. E-mail não é aceito como login de novos funcionários. A lista e as ações usam só dados da própria loja: quem também acessa outra empresa aparece e responde igual a quem não acessa.
- **Convite e senha:** o cadastro não define senha. Ele gera um link de convite (72 horas) que a própria pessoa usa para criar a senha. Para logins da loja, o administrador também gera links de redefinição (24 horas) para entregar pessoalmente. **Todo login sem o código da loja** é gerenciado pela plataforma: a loja não muda o nome, e o link vai só para o e-mail da pessoa. Sem provedor de e-mail, ou se o login não for um e-mail, a saída é a [recuperação pela plataforma](docs/recuperacao-de-acesso.md) ou um novo login da loja.
- **Esqueci minha senha** (`/esqueci-senha`): resposta sempre igual, exista a conta ou não. O link chega por e-mail quando houver provedor; o login precisa ser um e-mail (contas criadas pela plataforma). Para funcionários criados pela loja, o administrador gera o link. Links têm uso único, guardados apenas como hash e entregues no fragmento da URL (`#token=`), que não aparece em registros do servidor. Redefinir encerra todas as sessões anteriores.
- **Alterar a própria senha:** botão com ícone de chave no menu, para qualquer cargo. Encerra as outras sessões.
- **Limites de tentativas** compartilhados entre os processos, no banco: login da loja (10 por conta e 50 por IP em 15 minutos), painel (5 e 20), segundo fator (5), pedidos de redefinição (3 por conta e 10 por IP). Atrás de proxy, configure `PDV_PROXIES_CONFIAVEIS`.
- **Content-Security-Policy** com nonce a cada resposta: só os scripts da aplicação executam. Os estilos inline continuam permitidos. Veja `PDV_CSP` em `.env.example`.

## Indicadores de gestão

- **Margem bruta por produto:** coluna na lista e prévia no formulário, separada do markup. Custo R$ 60 e venda R$ 100 resultam em margem de 40%. Venda abaixo do custo mostra valor negativo. Custo/venda não positivos mostram margem indisponível; taxas, impostos e despesas não estão incluídos.
- **Horários de pico:** seção do dashboard com filtro de datas (até 93 dias), quantidade e valor das vendas concluídas em cada hora, incluindo empates no pico. O relatório usa o fuso de São Paulo, respeita a empresa autenticada e permite consulta apenas a administrador/gerente. Atualiza a cada 60 segundos enquanto a tela está ativa.
- Não é necessário migrar o banco para esses indicadores. Os demais recursos pendentes continuam no [plano de evolução](docs/plano-evolucao-saas.md).

Verifique os cálculos com `npm run test:indicadores`. Os testes de integração e leitura móvel fazem parte de `npm run test:e2e` (requer build e navegador Playwright).

## Requisitos

- **Node.js 22.12 ou superior** e npm.
- Navegador atualizado.
- Internet para instalar dependências e fazer o primeiro build, inclusive o download da fonte.

## Demonstração com dados fictícios

Na pasta do projeto:

```bash
npm ci
npm run demo:setup
npm run demo:dev
```

Abra **http://localhost:3000**. O preparo informa o usuário `demo` e uma senha aleatória, armazenados somente em `.env.demo`. Não existe senha universal `admin`.

Os comandos `demo:*` usam exclusivamente **`prisma/demo.db`**, com empresa e usuário próprios. Ignoram o `DATABASE_URL` da instalação real e não sobrescrevem `.env`. Se já houver uma demonstração antiga, o preparo migra esse arquivo fictício, mantém seus dados e provisiona o usuário da demonstração. Repetir o preparo não repõe o estoque nem apaga vendas; ele revalida as credenciais da demonstração e revoga suas sessões anteriores.

Para apresentar com build otimizado, pare o modo de desenvolvimento:

```bash
npm run demo:build
npm run demo:start
```

As modalidades normal e de demonstração compartilham a porta 3000 e a pasta `.next`: execute uma de cada vez e refaça o build após mudar de versão. A demonstração não é ativada por uma senha especial em um banco real.

### Roteiro de apresentação

1. Entre com a credencial exibida no preparo e abra o caixa com R$ 100.
2. Adicione `001` — uma água de R$ 2,50.
3. Digite a etiqueta fictícia **`2100010002500`** — 250 g de granola a R$ 32/kg, total R$ 8.
4. Confira a venda de R$ 10,50 e registre R$ 20 em dinheiro: troco R$ 9,50.
5. Abra o comprovante não fiscal; sem impressora, use a prévia ou salve em PDF.
6. Confira histórico, estoque e indicadores.
7. Feche o caixa: sem outras movimentações, o saldo esperado é R$ 110,50.

O catálogo contém seis produtos por unidade/peso, incluindo duas peças de vestuário separadas. Não existe módulo de grade de tamanho/cor. Leitor, impressora e desempenho devem ser conferidos no equipamento real.

## Instalação nova com banco próprio

**Se já existe `.env` ou banco com dados, preserve ambos e leia a seção de migração.** Não substitua o banco pelo arquivo da demonstração.

```bash
npm ci
```

Copie `.env.example` para `.env` somente se o arquivo não existir:

```powershell
# Windows PowerShell
Copy-Item .env.example .env
```

```bash
# Linux/macOS
cp -n .env.example .env
```

Preencha no `.env`:

| Variável | Uso |
| --- | --- |
| `DATABASE_URL` | `file:./dev.db` usa `prisma/dev.db`. |
| `PDV_SESSION_SECRET` | Segredo aleatório de pelo menos 32 caracteres. Sem fallback de desenvolvimento. |
| `PDV_COOKIE_SECURE` | `false` para localhost HTTP; `true` para HTTPS. |
| `APP_ORIGIN` | Origem pública exata, por exemplo `https://app.seudominio.com.br`, sem `/` final. Em localhost pode ficar vazia. |
| `EMPRESA_ID`, `EMPRESA_NOME` | ID estável escolhido para a loja e seu nome. Sem ID, será gerado um e informado pelo comando. Guarde-o para novos funcionários. |
| `ACCOUNT_LOGIN`, `ACCOUNT_PASSWORD`, `ACCOUNT_NAME` | Login/e-mail, senha de 12–256 caracteres e nome do administrador a provisionar. |
| `ACCOUNT_ROLE` | `ADMINISTRADOR`, `GERENTE` ou `CAIXA`. Uma empresa nova precisa de administrador. |
| `ACCOUNT_RESET_EXISTING` | `false` preserva credenciais existentes. `true` reativa um login existente da empresa escolhida, com senha nova, e cancela sessões e links. Exige o cargo atual em `ACCOUNT_ROLE` e nunca cria conta. Para senha esquecida, use a [recuperação de acesso](docs/recuperacao-de-acesso.md). |

Gere o segredo:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Depois de configurar uma instalação nova:

```bash
npm run db:init
npm run account:create
npm run dev
```

`db:init` cria o schema versionado e verifica a versão em execuções seguintes. **Não cria usuários ou senhas padrão.** `account:create` é provisionamento administrativo por terminal, não cadastro público. O login lê o hash no banco; mudar a variável `ACCOUNT_PASSWORD` sem executar o provisionamento não muda a senha.

`PDV_LOGIN_USER` e `PDV_LOGIN_PASSWORD` só alimentam a preparação do banco fictício nos comandos de demonstração. Não permitem entrar diretamente em uma instalação normal. `SUPER_ADMIN_EMAIL` e `SUPER_ADMIN_PASSWORD` não concedem login global; a conta do painel é criada explicitamente por `npm run admin:create`.

Para criar um funcionário, mantenha o `EMPRESA_ID` da loja, escolha outro `ACCOUNT_LOGIN`, nome, senha e cargo e execute `account:create`. Não há vinculação automática de um login já pertencente a outra empresa. Ao terminar, remova os campos de senha de provisionamento do `.env` se não precisar deles; o hash permanece no banco.

Para compilar e iniciar localmente:

```bash
npm run build
npm run start:local
```

## Atualização de banco antigo

A migração **não é executada ao abrir o site**. Ela foi testada em arquivos fictícios, não no seu notebook. Consulte o [procedimento operacional](docs/multiempresa-operacional.md) e ensaie primeiro com uma cópia.

1. Pare o servidor antigo, preserve seu `.env` e faça uma cópia externa do banco.
2. Defina `MIGRATION_EMPRESA_ID` como a empresa dona de todos os dados da instalação antiga. Preencha `MIGRATION_EMPRESA_NOME` se ela ainda não existir.
3. Execute `npm run db:migrate:legacy` sobre a cópia. O comando também cria um backup consistente antes das alterações e informa seu caminho.
4. Confira as contagens, valores, estoque, configurações e histórico. Se houver referências inválidas ou mais de um caixa aberto, a migração falha e reverte as alterações.
5. Provisione um administrador com senha nova. **Contas SaaS antigas ficam bloqueadas**, porque podiam conter senhas de seed que nunca eram utilizadas pelo login anterior.
6. Para reativar explicitamente um login antigo da empresa, use `ACCOUNT_RESET_EXISTING=true`, uma senha nova e o cargo atual com `account:create`; depois volte a opção para `false`.
7. Só depois do ensaio, repita o procedimento no banco escolhido para uso.

Os registros antigos mantêm IDs, datas, estoque e valores; operadores históricos desconhecidos ficam nulos. A numeração da empresa continua a partir da maior venda existente. Tokens de sessão antigos deixam de funcionar: todos precisam entrar novamente.

`db:push` agora é um alias do instalador seguro para compatibilidade. Não execute `npx prisma db push`, `migrate reset` ou SQL experimental contra um banco com dados. Para PostgreSQL, veja [o guia próprio](docs/postgresql-producao.md).

## Valores em centavos (schema v6)

Vendas, pagamentos, troco, custos e caixa são calculados em centavos inteiros. As telas e APIs continuam em reais. Um banco v5 é atualizado por `npm run db:init`, com conferência de todos os valores; se houver divergência antiga, a atualização para e lista os registros.

Valores digitados e importados seguem uma [regra única de leitura](docs/entrada-de-numeros.md): `1,5` e `1.5` valem o mesmo, e uma quantidade ambígua como `1.500` é recusada em vez de adivinhada.

- `npm run db:centavos:conferir`: mostra antes, sem alterar nada, o que bloquearia a atualização.
- `npm run db:centavos:reverter -- --confirmar`: volta o banco para a v5, mantendo as vendas.

Procedimento completo: [valores em centavos](docs/plano-centavos-v6.md).

## Permissões

| Ação | Administrador | Gerente | Caixa |
| --- | --- | --- | --- |
| Buscar produtos, registrar venda e consultar/imprimir vendas da loja | Sim | Sim | Sim |
| Alterar produtos/categorias, importar catálogo e ajustar estoque | Sim | Sim | Não |
| Abrir/fechar caixa, sangria e reforço | Sim | Sim | Não |
| Indicadores e relatórios gerenciais | Sim | Sim | Não |
| Alterar configurações da loja/balança | Sim | Não | Não |
| Gerenciar funcionários e assinatura da loja | Sim | Não | Não |
| Ver avisos de vencimento da assinatura | Sim | Sim | Não |
| Alterar a própria senha | Sim | Sim | Sim |

O caixa aguarda abertura por administrador/gerente. APIs recusam ações sem permissão, mesmo quando chamadas diretamente. Respostas ao caixa omitem custos e margem. Consultas operacionais sem contexto de empresa falham; trocar IDs ou enviar `empresaId` no corpo não concede acesso a outra loja.

As sessões duram até 12 horas, podem ser revogadas e verificam vínculo/cargo/status no banco a cada requisição. Logout revoga o cookie no servidor. A interface recarrega a sessão ao entrar/sair e descarta cache/carrinho; abas antigas são avisadas da troca, e o servidor recusa uma sessão de aba incompatível com o cookie atual.

## Verificação

```bash
npm run test:pagamentos
npm run test:entradas
npm run test:tenancy
npm run test:operational
npm run test:plataforma
npm run test:indicadores
npx tsc --noEmit
npm run lint
npm run build
```

PostgreSQL (somente servidor local e descartável; o script recusa outros hosts):

```bash
PDV_TEST_POSTGRES_URL="postgres://usuario:senha@localhost:5432/postgres?sslmode=disable" npm run test:postgres
```

Health checks: `GET /api/health` (processo) e `GET /api/health/ready` (banco, versão do schema e configuração de produção).

Para testar APIs e navegador com duas empresas fictícias:

```bash
npx playwright install chromium
npm run test:e2e
```

O teste abre um servidor exclusivo na porta **3137**, cria seu próprio banco em `work/e2e/` e o remove ao terminar. Não usa o banco normal nem o da demonstração. As credenciais dos arquivos de teste são apenas dessas fixtures descartáveis. Bancos, logs e rastros ficam ignorados pelo Git. Um encerramento forçado do processo pode deixar artefatos em `work/`, que podem ser removidos depois de parar os testes.

O ensaio histórico também continua disponível com `npm run lab:tenancy`; ele é separado da implementação operacional. Veja [o laboratório](docs/ensaio-migracao-multiempresa.md) e [o plano de evolução](docs/plano-evolucao-saas.md).

## Próximas etapas comerciais

- Contratar hospedagem e PostgreSQL gerenciado; ativar backups e monitoramento.
- Escolher um provedor real de cobrança e concluir os [ajustes e testes de sandbox](docs/integracoes-externas.md).
- Integrar um provedor de e-mail transacional (redefinição de senha e avisos de vencimento já usam a interface `ProvedorEmail`).
- Ensaiar a [atualização para a v6](docs/plano-centavos-v6.md) com cópia de uma base real e, depois de um ciclo estável, remover as colunas antigas em reais (v7).
- Implementar a [rotação de chaves](docs/rotacao-chaves.md).
- Integrar emissão fiscal do Paraná com os requisitos do lojista e do contador.
- Validar impressão, leitores e desempenho no notebook de apresentação.

Não versione `.env`, `.env.demo`, senhas, certificados, bancos ou backups. A `.env.example` é apenas um modelo sem credenciais reais.
