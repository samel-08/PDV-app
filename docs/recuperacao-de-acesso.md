# Recuperação de acesso

Como uma pessoa volta a entrar no sistema, quem pode ajudar e o que fazer
enquanto não há provedor de e-mail. O procedimento pelo terminal é da equipe da
plataforma, nunca da loja.

## Quem recupera o quê

| Conta | Como reconhecer | Caminho |
| --- | --- | --- |
| **Login da loja** | Termina no código da loja, como `maria.k3x9fa` | O administrador gera o link em **Funcionários** e o entrega à pessoa |
| **Conta da plataforma** com e-mail | O login é um e-mail | "Esqueci minha senha", ou um link pedido pelo administrador. Nos dois casos, ele vai só para esse e-mail |
| **Conta da plataforma** sem e-mail | Login antigo, como `maria` | Só pelo terminal, ou com um novo login da loja |
| **Conta do painel** (`/admin`) | Super administrador | `npm run admin:create` com `ADMIN_RESET_EXISTING=true` |

**Hoje nenhum e-mail é enviado em produção.** Até haver provedor, toda conta da
plataforma depende do terminal ou de um novo login da loja.

## Regras que o sistema garante

- A loja não redefine contas da plataforma e não recebe o link delas. Nenhuma tela ou
  resposta dela indica se a pessoa acessa outra empresa.
- O link vai para o login gravado, nunca para um endereço informado no pedido.
- Links têm uso único e são guardados só como hash. O mais novo cancela os
  anteriores, e definir a senha encerra todas as sessões da pessoa.
- Um link gerado por um administrador só vale enquanto ele administrar aquela loja.
- Links gerados pela loja antes da versão 6 para logins sem o código dela não
  valem mais.

**O que não é garantido:** o sistema não confirma que o e-mail pertence à pessoa.
Se ele foi digitado errado no cadastro, o link vai para quem tiver aquele
endereço. Confira os e-mails com cada pessoa antes de ligar um provedor.

## Emergência pelo terminal

`npm run senha:link` gera um link de uso único, válido por uma hora. Quem opera
**não conhece nem define a senha**. O comando não cria conta, empresa ou vínculo e
não muda nome, cargo ou bloqueio.

### Antes de começar

- Acesso ao servidor com a mesma versão do código, as dependências instaladas
  (`npm ci --include=dev`) e as variáveis de produção. O comando lê o `.env`. Se as variáveis já
  estão no ambiente, use `node --import tsx scripts/senha-link.ts` no lugar de
  `npm run senha:link --`.
- `DATABASE_URL` do banco certo e `APP_ORIGIN` com o endereço público.
- Um chamado aberto, com o nome de quem pediu.

Quem tem esse acesso alcança qualquer conta. Limite-o a poucas pessoas, com login
individual no servidor.

### 1. Confirme quem está pedindo

1. O pedido da loja não basta. Fale com a **própria pessoa**, por um contato que já
   estava no contrato ou no cadastro. Não use o telefone ou o e-mail informado no
   pedido.
2. Peça o login exato e um documento, ou outro dado combinado no contrato.
3. À loja, responda sempre o mesmo: "vamos falar com a pessoa". Não comente se a
   conta existe nem se ela acessa outra empresa.

### 2. Confira a conta, sem alterar nada

```bash
npm run senha:link -- --login pessoa@exemplo.com
```

O comando mostra nome, situação, data de criação, último acesso, empresas e cargos.
Compare com o que a pessoa informou. **Na dúvida, pare.**

Se o login não existir, o comando recusa e não cria nada. Confirme o login com a
pessoa; não tente variações.

### 3. Gere o link

Repita com o código da conta mostrado no passo 2:

```bash
npm run senha:link -- --login pessoa@exemplo.com --conta <código> --responsavel "Seu nome" --motivo "Chamado 123"
```

Se o código não for o da conta daquele login, o comando recusa. Isso evita trocas entre
um passo e outro, mas **não percebe um login que já veio errado**: se o login digitado
for de outra pessoa, o código também será o dela. A proteção é comparar o nome mostrado
com o documento. Se o nome for genérico, como "Administrador", confira também a empresa
e o contrato.

### 4. Entregue e encerre

1. Entregue o link só à pessoa, no mesmo contato confirmado, e peça que ela o use
   durante a conversa. Quem tiver o link define a senha.
2. Confirme que ela entrou.
3. Limpe a tela do terminal e registre no chamado como a identidade foi conferida.

Se o link for para o lugar errado, gere outro na hora: o anterior deixa de valer. Se
ele já tiver sido usado, gere o novo com a pessoa certa. Definir a senha outra vez
encerra as sessões abertas. Depois, trate o caso como acesso indevido.

## Auditoria

| Ação em `AuditLog` | Quando |
| --- | --- |
| `SENHA_LINK_TERMINAL` | Link emitido pelo terminal, com responsável, motivo e validade. Não pertence a nenhuma loja |
| `SENHA_REDEFINIDA` | Senha definida pela pessoa, com a origem: terminal, e-mail ou administrador |
| `SENHA_LINK_GERADO` | Link pedido na tela Funcionários |
| `ACESSO_REDEFINIDO_TERMINAL` | `account:create` em modo de redefinição |
| `ADMIN_REDEFINIDO_TERMINAL` | `admin:create` em modo de redefinição, para contas do painel |

O painel mostra os últimos 50 registros de cada empresa. O link emitido pelo terminal
não aparece lá, porque não pertence a uma empresa. Consulte o banco:

```sql
SELECT "createdAt", "acao", "entidadeId", "detalhes" FROM "AuditLog"
WHERE "acao" IN ('SENHA_LINK_TERMINAL', 'SENHA_REDEFINIDA', 'ACESSO_REDEFINIDO_TERMINAL', 'ADMIN_REDEFINIDO_TERMINAL')
ORDER BY "createdAt" DESC;
```

O responsável é o nome **informado** por quem operou, sem verificação. Consultas (passo 2)
e tentativas recusadas não ficam na auditoria. Guarde também o registro de acessos do
próprio servidor.

## Casos em que o link é recusado

| Situação | O que fazer |
| --- | --- |
| Acesso bloqueado pela loja | A loja decide se reativa. Sem outro acesso ativo, não há link |
| Conta bloqueada (`Usuario.status`), como as antigas após a migração legada | `account:create` em modo de redefinição, abaixo |
| Empresa inativa | Resolva a situação da empresa antes |
| Mais de um acesso ativo | O link funciona, mas o login continua recusado, com a mensagem comum de senha inválida: o sistema ainda não tem escolha de empresa. Veja abaixo |

Para uma pessoa com mais de um acesso ativo, **ela** escolhe qual manter, e a plataforma
faz a mudança. Ainda não há tela nem comando para isso. Não peça a uma loja que bloqueie
a pessoa nem explique o motivo: isso revelaria o outro acesso.

### `account:create` com `ACCOUNT_RESET_EXISTING=true`

Serve para **reativar uma conta bloqueada**, não para atender senha esquecida:

- Quem opera define e conhece a senha, que fica em texto no `.env` até ser apagada.
- **Reativa** a conta e o vínculo, e cancela sessões e links pendentes.
- Exige `ACCOUNT_ROLE` igual ao cargo atual, sem valor padrão. Não muda nome nem cargo. A
  única exceção é um cargo antigo, fora de `ADMINISTRADOR`, `GERENTE` e `CAIXA`, que não
  permite entrar: aí vale o cargo informado. Confirme-o com a loja.
- Recusa login inexistente e conta com vínculo em mais de uma empresa.
- Não pede confirmação. Um login trocado pelo de um colega com o mesmo cargo muda a
  senha do colega.

Antes de usar, confirme a identidade como no passo 1 e confira a conta com
`npm run senha:link -- --login <login>`, que também mostra contas bloqueadas. Se a pessoa
errou a senha muitas vezes, pode ser preciso esperar 15 minutos para entrar.

Depois do uso, volte a opção para `false`, apague `ACCOUNT_PASSWORD` do `.env` e peça
à pessoa que troque a senha no primeiro acesso.
