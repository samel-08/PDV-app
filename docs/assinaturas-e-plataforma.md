# Assinaturas, licenças e painel da plataforma

Primeira versão comercial sobre a base multiempresa em SQLite. Tudo aqui funciona localmente, com cobrança **simulada**. Nenhum provedor de pagamento foi contratado e nenhum valor comercial foi fixado.

## O que foi entregue

| Área | Estado | Onde |
| --- | --- | --- |
| Situação da licença por empresa | Implementado e testado | `src/lib/plataforma/licenca-regras.ts`, `licencas.ts` |
| Restrição operacional no servidor | Implementado e testado | `src/lib/tenant-route.ts` (`assertLicenca`) |
| Aviso de vencimento na interface | Implementado | `src/components/licenca-aviso.tsx` |
| Exportação CSV de vendas | Implementado e testado | `src/app/api/vendas/exportar`, botão no histórico |
| Painel Super Admin (`/admin`) | Implementado e testado | `src/app/admin`, `src/app/api/admin`, `src/lib/plataforma` |
| Auditoria das ações administrativas | Implementado e testado | `src/lib/plataforma/auditoria.ts` → `AuditLog` |
| Cobrança independente do provedor | Interface + provedor simulado | `src/lib/plataforma/cobranca/` |
| Webhook idempotente | Implementado e testado (simulado) | `src/app/api/webhooks/pagamentos/[provedor]` |
| Asaas / Mercado Pago | **Não implementado** | Ver “Integração futura” |

## Estados da licença

O status gravado em `LicencaEmpresa.status` é `ATIVA`, `SUSPENSA` ou `CANCELADA`. O vencimento é sempre calculado pela data; não existe tarefa agendada que grave `VENCIDA`.

| Estado | Quando | Operação |
| --- | --- | --- |
| `ATIVA` | Dentro da validade | Normal |
| `A_VENCER` | Faltam até `PDV_LICENCA_AVISO_DIAS` (padrão **3**) | Normal, com aviso amarelo |
| `EM_TOLERANCIA` | Venceu há menos de `PDV_LICENCA_TOLERANCIA_DIAS` (padrão **0**) | Normal, com aviso amarelo |
| `VENCIDA` | Passou o vencimento e a tolerância | **Restrita** |
| `SUSPENSA` | Ação administrativa (ou valor antigo `BLOQUEADA`) | **Restrita** |
| `CANCELADA` | Ação administrativa | **Restrita** |
| `SEM_LICENCA` | Empresa sem licença | Normal; restrita só com `PDV_LICENCA_OBRIGATORIA=true` |

O vencimento é o último instante do dia em São Paulo (`23:59:59.999-03:00`), seguindo a intenção documentada: aviso três dias antes, vencimento no dia de aniversário e restrição no dia seguinte quando a tolerância é zero. O deslocamento fixo de -03:00 assume que o Brasil continua sem horário de verão.

Status desconhecido é tratado como suspensão. Configuração inválida volta ao padrão (nunca amplia o acesso).

### Modo restrito

O `tenantRoute` recusa **qualquer escrita** com HTTP **402** e `codigo: "LICENCA_RESTRITA"`, inclusive chamadas diretas à API e rotas criadas no futuro. Exceções explícitas em `ESCRITAS_SEM_LICENCA`:

- `POST /api/caixa/fechar` — encerrar o caixa do dia;
- `POST /api/auth/logout`.

Continuam liberados: login, consultas, relatórios, histórico, impressão de comprovantes e `GET /api/vendas/exportar`. Nenhum dado é apagado ou ocultado.

### Renovação

- Dentro da validade ou da tolerância: soma os dias ao vencimento atual (mantém o aniversário).
- Depois da restrição: conta a partir de hoje.
- Licença cancelada não é renovada antes de ser reativada.
- **Pagamento renova datas, mas não remove suspensão.** Suspensão é decisão administrativa.
- **Reativar não renova.** Uma licença vencida reativada continua restrita até a renovação.

## Painel da plataforma

### Primeiro acesso

```bash
npm run db:init        # atualiza o banco (backup automático só no SQLite; no PostgreSQL, faça pg_dump antes)
# preencha ADMIN_NAME, ADMIN_LOGIN e ADMIN_PASSWORD (12–256) no .env
npm run admin:create
```

Abra `/admin/login`. Depois, remova `ADMIN_PASSWORD` do `.env`. Para redefinir a senha e revogar as sessões do painel, use `ADMIN_RESET_EXISTING=true` uma vez; isso também remove a verificação em duas etapas da conta (recuperação de quem perdeu o aparelho e os códigos).

### Verificação em duas etapas

Em produção (ou com `PDV_ADMIN_2FA_OBRIGATORIO=true`) o painel só abre a tela **Segurança** até a conta cadastrar um aplicativo autenticador (TOTP: Google Authenticator, Microsoft Authenticator, Authy, 1Password e similares). Enquanto isso, as APIs do painel respondem 403 `SEGUNDO_FATOR_PENDENTE`.

- **Cadastro:** a tela mostra um QR Code, a chave para digitar e um link `otpauth://` para o mesmo aparelho. O QR Code é desenhado no navegador, sem serviço externo. O primeiro código confirma o cadastro, gera **10 códigos de recuperação** (mostrados uma vez, com copiar e baixar) e encerra as outras sessões do painel.
- **Login:** a senha correta não abre o painel. Ela emite um cookie de 5 minutos, válido só em `/api/admin/auth`. A sessão é criada com o código do aplicativo ou com um código de recuperação, e entrar com um código de recuperação leva à tela Segurança.
- **Proteções:**
  - O segredo é cifrado com AES-256-GCM. A chave é derivada de `PDV_CHAVE_DADOS` e o id da conta entra como dado associado.
  - Os códigos de recuperação são guardados como HMAC-SHA256.
  - Cada código do aplicativo vale uma única vez (passo gravado com atualização condicional).
  - O segundo fator aceita 5 tentativas em 15 minutos por conta, e a senha pedida para desativar tem o mesmo limite.
  - Ativação, novos códigos, desativação e o método usado em cada login vão para a auditoria.
- **Novos códigos e desativação** exigem o código atual; a desativação exige também a senha.

O comando recusa logins que pertencem a lojas: contas operacionais nunca viram SUPER_ADMIN, e o SUPER_ADMIN não entra no PDV das lojas.

### Funcionalidades

- Listar empresas com plano, situação, vencimento e número de usuários.
- Cadastrar empresa com administrador da loja e licença inicial numa única transação.
- Criar planos com nome, duração e mensalidade em centavos.
- Atribuir/alterar plano, renovar manualmente (dias livres, padrão do plano), suspender e cancelar (motivo obrigatório) e reativar.
- Consultar usuários da loja (sem hash de senha), cobranças e os últimos 50 registros de auditoria.
- Gerar cobrança simulada e confirmar o pagamento simulado.

### Segurança

| Camada | Proteção |
| --- | --- |
| Middleware | `/admin` e `/api/admin` exigem o cookie `pdv_admin_session`; sem ele, redireciona ou responde 401. |
| Token | JWT HS256 com audiência `pdv-plataforma`; o token das lojas (`pdv-operacional`) não é aceito, nem o contrário. |
| Sessão | Registro revogável em `SessaoAdmin`, 4 horas, cookie `HttpOnly` e `SameSite=Strict`. |
| Autorização | `adminRoute` relê `status` e `roleGlobal` no banco a cada requisição; rebaixar vale imediatamente. |
| Escrita | `Origin` obrigatório, como nas rotas das lojas. |
| Login | Mensagem genérica; limite de 5 tentativas por login e 20 por IP em 15 minutos, no banco (vale entre processos). |
| Segundo fator | TOTP obrigatório em produção, com códigos de recuperação; veja acima. |
| Interface | 403, falha de rede ou de servidor mostram o motivo com "Tentar novamente" e "Entrar com outra conta" (antes, o painel carregava para sempre). |
| Auditoria | Toda ação grava `AuditLog` na mesma transação, com autor, papel, IP e navegador; campos com senha/token/segredo são removidos. |
| Contrato estático | `tests/operational/scope.test.ts` exige `adminRoute` em `/api/admin`, `webhookRoute` em `/api/webhooks` e proíbe que rotas/serviços das lojas importem a camada da plataforma. |

O IP vem de `X-Forwarded-For`: vale o N-ésimo endereço a partir da direita, com N = `PDV_PROXIES_CONFIAVEIS` (padrão 1; 0 desliga os limites por IP). Os endereços à esquerda são informados pelo cliente e são ignorados.

### Regras de cobrança e avisos de vencimento

Em **Regras de cobrança** (`/admin/configuracoes`) o super admin define a antecedência do aviso e a tolerância após o vencimento (0 a 60 dias cada). Os valores ficam no banco (`ConfiguracaoPlataforma`), valem para todas as empresas, são auditados e substituem `PDV_LICENCA_AVISO_DIAS` e `PDV_LICENCA_TOLERANCIA_DIAS`, que passam a ser só os valores iniciais. Todos os processos leem o banco a cada consulta e aplicam o valor novo na hora. Sem registro no banco, cada processo usa o próprio ambiente, que precisa ser igual em todos.

Os avisos internos (`NotificacaoEmpresa`) aparecem no sino do topo para administrador e gerente:

| Tipo | Quando | Chave (evita duplicar) |
| --- | --- | --- |
| `ANTECEDENCIA` | De 1 até N dias civis antes do vencimento (N = antecedência) | `ANTECEDENCIA:licença:dia-do-vencimento` |
| `VENCIMENTO` | No dia do vencimento | `VENCIMENTO:licença:dia-do-vencimento` |
| `ATRASO` | Depois do vencimento | `ATRASO:licença:dia-do-vencimento` |

A chave é única por empresa. Chamadas simultâneas não duplicam o aviso, e uma renovação muda o dia do vencimento, marcando como lidos os avisos não lidos do período anterior. Para o administrador, o aviso traz "Pagar agora", que leva à tela Assinatura. `npm run notificacoes:enviar` gera os avisos de todas as empresas e envia por e-mail os pendentes, para os administradores com login em formato de e-mail e para o e-mail da empresa. Cada aviso tem no máximo 5 tentativas, em até 7 dias. O controle é por destinatário (`EnvioNotificacao`): quem já recebeu não recebe de novo quando outro falha. Sem provedor de e-mail configurado, nada é enviado e os avisos internos continuam funcionando.

## Cobrança da mensalidade

### Separação obrigatória

| | Mensalidade do PDV | Vendas do lojista |
| --- | --- | --- |
| Tabelas | `CobrancaLicenca`, `WebhookEvent` | `Venda`, `PagamentoVenda` |
| Código | `src/lib/plataforma/cobranca/` | `src/lib/pagamentos.ts`, `vendas-service.ts` |
| Acesso | Cliente global, só painel/webhook | Cliente com escopo de empresa |

O cliente das lojas (`src/lib/db.ts`) não enxerga `CobrancaLicenca`. Um teste estático impede importações cruzadas, e o teste de integração confere que confirmar uma mensalidade não cria `PagamentoVenda`.

### Checkout do lojista (v4)

Tela **Assinatura** (`/assinatura`, só ADMINISTRADOR): plano, situação, validade, botões
“Pagar com Pix” e “Pagar com cartão” conforme `provedor.metodos`, cobranças pendentes com o código
Pix (ou o link da página do provedor para cartão) e histórico. Enquanto houver cobrança pendente a
tela consulta `GET /api/assinatura` a cada 5 s; a consulta **nunca** altera status ou licença.

- `POST /api/assinatura/checkout` `{ metodo, chaveIdempotencia }`: o preço vem de
  `Plano.valorCentavos` (definido no painel; sem valor = checkout indisponível), nunca do navegador.
  A mesma chave devolve a mesma cobrança; uma cobrança pendente válida do mesmo método é reaproveitada.
  Liberado mesmo com licença restrita (é o caminho para regularizar).
- Cartão: o PDV nunca recebe dados de cartão; o provedor real devolve `checkoutUrl` (página hospedada).
- A licença só muda quando o **provedor** confirma pelo webhook. O simulador do lojista
  (`POST /api/assinatura/simulador`, ações aprovar/recusar/expirar/estornar) existe apenas com
  `PDV_PAGAMENTO_SIMULADO=true`, faz o papel do provedor e usa o mesmo `processarEventoPagamento`;
  com a simulação desligada responde 503.
- Rotas do lojista só importam a fachada `src/lib/plataforma/assinatura-lojista.ts`, que recebe o
  `empresaId` da sessão (contrato estático em `tests/operational/scope.test.ts`).

### Estados da cobrança

| Status | Como chega | Efeito na licença |
| --- | --- | --- |
| `PENDENTE` | checkout/painel | nenhum |
| `PAGO` | `PAGAMENTO_CONFIRMADO` (de PENDENTE ou EXPIRADO) | renova `duracaoDias` do plano; guarda `diasConcedidos` |
| `CANCELADO` | `PAGAMENTO_CANCELADO` (recusa) ou falha ao criar no provedor | nenhum; pagamento posterior vai para conferência manual |
| `EXPIRADO` | `PAGAMENTO_EXPIRADO` | nenhum; confirmação tardia ainda é aceita |
| `ESTORNADO` | `PAGAMENTO_ESTORNADO` (de PAGO) | devolve exatamente `diasConcedidos` (auditado como `LICENCA_DIAS_ESTORNADOS`) |

Transições são atômicas (`updateMany` condicionado ao status atual): confirmações simultâneas
renovam uma vez só. Renovação e estorno usam compare-and-swap no vencimento da licença.

### Fluxo

1. `criarCobranca` grava `CobrancaLicenca` como `PENDENTE`, com auditoria, e só depois chama o provedor, **fora da transação**. Se o provedor falhar, a cobrança fica `CANCELADO`.
2. O provedor chama `POST /api/webhooks/pagamentos/{provedor}`. A rota limita o corpo a 64 KB e o provedor valida a autenticidade. Falha → 401 sem detalhes.
3. `processarEventoPagamento`, numa transação:
   - registra `WebhookEvent`; `(provider, eventId)` repetido → `DUPLICADO`;
   - cobrança já paga → `JA_PAGA` (dois eventos diferentes não renovam duas vezes);
   - valor diferente ou cobrança cancelada → evento guardado com `erro`, sem renovar;
   - marca `PAGO`, renova a licença e audita como `SISTEMA`.
4. Respostas 200 para duplicados/ignorados evitam reenvio infinito. Falha inesperada → 500 para o provedor tentar de novo.

### Provedor simulado

Desligado por padrão. Para testes locais:

```bash
PDV_PAGAMENTO_SIMULADO=true
# só para testar o webhook HTTP:
PDV_PAGAMENTO_SIMULADO_SEGREDO=<32+ caracteres aleatórios>
```

O botão “Simular pagamento” do painel usa o mesmo `processarEventoPagamento`. O webhook simulado exige o cabeçalho `x-pdv-simulado-assinatura` com HMAC-SHA256 do corpo bruto.

### Integração futura (Asaas ou Mercado Pago)

Para um provedor real, implemente `ProvedorCobranca` (`src/lib/plataforma/cobranca/tipos.ts`) e registre-o em `obterProvedor`. A revisão da interface encontrou ajustes obrigatórios no serviço antes de um provedor real: veja [integracoes-externas.md](integracoes-externas.md).

| Tarefa | Asaas | Mercado Pago |
| --- | --- | --- |
| Criar cobrança | API de cobranças/assinaturas | Preferências/Assinaturas |
| Autenticar webhook | Token configurado no painel do provedor, comparado em tempo constante | Assinatura `x-signature` (HMAC), com `x-request-id` |
| Evento → `EventoPagamento` | Mapear pagamento confirmado/recebido e cancelado/estornado | Mapear `payment` aprovado/cancelado, buscando o pagamento pela API |
| Credenciais | Variáveis de ambiente no servidor; nunca no repositório | Idem |

Antes de integrar: confirmar tarifas, Pix recorrente, boleto, prazos de compensação (que definem a tolerância), chargeback e ambiente de homologação (sandbox). O adaptador deve mapear os eventos do provedor para os cinco tipos normalizados (`PAGAMENTO_CONFIRMADO`, `_CANCELADO`, `_EXPIRADO`, `_ESTORNADO`, `OUTRO`) e declarar `metodos` conforme o contrato (ex.: só Pix no início). Criar tarefa de reprocessamento dos `WebhookEvent` com erro e, com cobrança recorrente, uma rotina para gerar a próxima cobrança antes do vencimento.

## Banco de dados

**Versão 6:** valores operacionais em centavos inteiros ([detalhes](plano-centavos-v6.md)) e `EnvioNotificacao`, o envio de avisos por destinatário. SQLite: `007_centavos.sql` e `008_envios.sql`; PostgreSQL: `0003_v6.sql` e `0004_v6_envios.sql`.

**Versão 5:** verificação em duas etapas (`SegundoFatorAdmin`, `CodigoRecuperacaoAdmin`), avisos (`NotificacaoEmpresa`), configuração da plataforma (`ConfiguracaoPlataforma`) e `TokenRedefinicaoSenha.finalidade` (redefinição ou convite). SQLite: `006_seguranca_notificacoes.sql`, com backup `antes-v5-*`; PostgreSQL: `0002_v5.sql`, aplicada como incremento sobre a v4.

**Versão 4:** `005_pagamentos_usuarios.sql` adiciona à `CobrancaLicenca` método, link
de checkout, Pix copia e cola, dias concedidos, chave de idempotência e datas de cancelamento/estorno;
`Plano.valorCentavos`; e a tabela `TokenRedefinicaoSenha` (preparada para a recuperação de senha).
`npm run db:init` atualiza bancos v2 ou v3 publicados com backup `antes-v4-*`. PostgreSQL:
[postgresql-producao.md](postgresql-producao.md).

Histórico: a versão do schema passou de **2** para **3** (`prisma/operational-migrations/004_admin.sql`, tabela `SessaoAdmin`). Nenhuma tabela operacional mudou.

- `npm run db:init` em banco v2 publicado: backup `VACUUM INTO` em `backups/` (hoje `antes-v6-*.db`), depois a atualização numa transação.
- Banco v2 com checksum diferente: recusado sem alteração.
- Demonstração: `npm run demo:setup` atualiza `prisma/demo.db` pelo mesmo caminho.
- O servidor **não** migra sozinho. Sem a atualização, as lojas funcionam, mas o login do painel falha por falta da tabela.

O checksum das migrações agora normaliza CRLF. Antes, `db:init`, `test:operational` e `test:tenancy` falhavam em qualquer checkout Windows com `core.autocrlf=true`.

### PostgreSQL

Implementado nesta versão: migração versionada, instalador, transferência e testes. Ver
[postgresql-producao.md](postgresql-producao.md).

## Verificação

```bash
npm run test:plataforma    # regras, exportação e integração com as rotas reais
npm run test:operational   # inclui atualização v2 a v5 → v6, vendas simultâneas e contrato estático das rotas
PDV_TEST_POSTGRES_URL=... npm run test:postgres   # mesma integração no PostgreSQL local + transferência
npm run test:tenancy
npm run test:pagamentos
npm run test:entradas
npm run test:indicadores
npx tsc --noEmit
npm run lint
npm run build
npm run test:e2e           # inclui plataforma.spec.ts (com verificação em duas etapas) e csp.spec.ts
```

## Limitações e pendências

- **Cobrança real:** nenhum provedor integrado; os valores dos planos são definidos no painel.
- **Configuração global:** aviso e tolerância são ajustados no painel, mas valem para todas as empresas; não há ajuste por cliente.
- **E-mail sem provedor real:** avisos e redefinição de senha usam a interface `ProvedorEmail`; só existe o simulado (fora de produção). WhatsApp não existe.
- **E-mail pode repetir em caso de queda:** se o processo cair entre o envio e a gravação, a mensagem sai de novo, a menos que o provedor use a chave de idempotência.
- **Sem cobrança automática:** a rotina agendada gera avisos, mas nada gera cobranças sozinho.
- **Gestão do painel:** não há tela para bloquear empresa (`Empresa.status`), gerenciar outros super admins ou desativar planos. A senha dos logins da loja é gerida pelo administrador dela (tela Funcionários), não pelo painel. A das demais contas depende de um provedor de e-mail ou da [recuperação pelo terminal](recuperacao-de-acesso.md).
- **Exportação:** só vendas. Produtos, estoque e movimentações de caixa ainda não têm exportação.
- **Reprocessamento:** eventos de webhook com erro ficam registrados, sem botão para reprocessar.
- **Auditoria:** consulta só pela empresa (últimos 50); não há busca global nem retenção definida. Registros sem empresa, como os links emitidos pelo terminal, só aparecem no banco.
- **2FA:** trocar `PDV_CHAVE_DADOS` ainda exige redefinir as contas do painel pelo terminal ([plano de rotação](rotacao-chaves.md)).
