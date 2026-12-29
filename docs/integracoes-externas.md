# Integrações externas: e-mail e pagamento da mensalidade

Situação: **só existem provedores simulados.** Nenhum fornecedor foi escolhido
ou contratado e nenhuma cobrança real é possível. Este documento reúne o que é
preciso decidir, implementar e testar para ligar um provedor de verdade.

Os detalhes de cada fornecedor (nomes de cabeçalho, prazos, limites) devem ser
confirmados na documentação oficial dele na hora da integração.

## Decisões que dependem do responsável pelo produto

- [ ] Fornecedor de pagamento e de e-mail, com tarifas e contrato.
- [ ] Meios aceitos na mensalidade: Pix, cartão ou ambos.
- [ ] Quem recebe (CNPJ, conta) e como a nota de serviço é emitida.
- [ ] Política de estorno, contestação e atraso (tolerância).
- [ ] Domínio de envio dos e-mails e acesso ao DNS dele.
- [ ] Retenção dos dados recebidos nos webhooks (LGPD).

## Pagamento da mensalidade

Contrato: `ProvedorCobranca`, em `src/lib/plataforma/cobranca/tipos.ts`. As
vendas das lojas não passam por aqui.

### O que já está pronto

- O valor vem do plano no servidor, nunca do navegador.
- Só o webhook autenticado libera a licença.
- Evento repetido não renova duas vezes; valor diferente não renova.
- Estorno devolve exatamente os dias concedidos.
- O corpo do webhook é lido com limite de 64 KiB, e a assinatura é conferida
  sobre o corpo original.
- O PDV nunca recebe dados de cartão: o provedor hospeda a página.

### O que falta no código antes de um provedor real

A revisão encontrou pontos que o simulador não exercita. Todos são
**obrigatórios** antes de cobrar de verdade.

| Ponto | Risco hoje | O que fazer |
| --- | --- | --- |
| Falha ao criar a cobrança | Qualquer erro marca `CANCELADO`. Num tempo esgotado o provedor pode ter criado a cobrança, e um pagamento dela cairia em conferência manual. | Separar recusa de resultado desconhecido. No segundo caso, manter pendente e consultar o provedor. Enviar `cobrancaId` como chave de idempotência e referência externa. |
| Webhook antes da referência | Se o evento chegar antes de `providerRef` ser gravado, a cobrança não é encontrada e a resposta é 200. O provedor não reenvia. | Localizar também pela referência externa (`cobrancaId`) ou responder erro temporário para o provedor repetir. |
| Webhook que só traz o id | `interpretarWebhook` é síncrono. Alguns provedores avisam só o id e exigem consulta à API. | Tornar o método assíncrono. A consulta deve ter tempo limite. |
| Valor ausente no evento | Sem `valorCentavos`, a renovação segue sem conferir o valor. | O adaptador real deve sempre informar o valor. Tratar a falta como erro. |
| Eventos com erro | Ficam em `WebhookEvent`, sem tela nem rotina de reprocessamento. | Criar rotina de conciliação e alerta. |
| Estorno parcial e contestação | Só existe estorno total. | Definir a regra e mapear os eventos. |
| Dados pessoais | O corpo do webhook é guardado por inteiro, até 20 mil caracteres. | Guardar só os campos necessários e definir retenção. |
| Escolha do provedor | `provedorAtivo` só conhece o simulado. | Variável `PDV_PAGAMENTO_PROVEDOR` e verificação de prontidão. |

### Autenticação e segredos

- Chave da API e segredo do webhook em variáveis separadas, no cofre da
  hospedagem, diferentes em homologação e produção.
- Assinatura conferida em tempo constante. Quando o provedor assinar data e
  hora, recusar eventos antigos (sugestão: 5 minutos).
- Token de webhook que chega em cabeçalho fixo é aceitável só com HTTPS e
  comparação em tempo constante.
- Prever dois segredos válidos ao mesmo tempo durante a troca
  ([rotação de chaves](rotacao-chaves.md)).
- Nunca registrar em log chave, token, código Pix ou corpo do evento.

### Webhooks

- Endereço: `POST /api/webhooks/pagamentos/{provedor}`, público e só por HTTPS.
- Responder 200 só depois de gravar. Responder 5xx para o provedor repetir.
- Os eventos podem chegar repetidos e fora de ordem. Uma confirmação depois da
  expiração é aceita; depois do cancelamento, vai para conferência manual.
- O webhook não é garantia de entrega. Uma rotina diária deve consultar as
  cobranças pendentes no provedor e aplicar o resultado pelo mesmo caminho.

### Falhas e tempos limite

| Situação | Comportamento esperado |
| --- | --- |
| Provedor lento | Tempo limite de 10 s na criação; a tela informa e permite tentar de novo com a mesma chave. |
| Erro 5xx ou rede | Até 3 tentativas com espera crescente, sempre com a mesma chave de idempotência. |
| Erro 4xx | Não repetir. Registrar o código do erro, sem o corpo. |
| Limite de chamadas | Respeitar o tempo indicado pelo provedor. |
| Provedor fora do ar | As lojas continuam vendendo. A tolerância cobre o atraso na confirmação. |

### Roteiro no sandbox

Usar só credenciais de sandbox, com valores e pagadores fictícios.

- [ ] Pix pago, expirado e pago depois de expirar.
- [ ] Cartão aprovado, recusado e estornado.
- [ ] O mesmo evento duas vezes e dois eventos ao mesmo tempo.
- [ ] Assinatura inválida, evento antigo e corpo alterado: 401, sem efeito.
- [ ] Valor diferente do cobrado: sem renovação e com alerta.
- [ ] Tempo esgotado na criação, seguido de pagamento.
- [ ] Webhook desligado por um dia, com recuperação pela conciliação.
- [ ] Soma do painel igual ao extrato do provedor.

A troca para produção exige autorização explícita e começa com uma cobrança de
valor baixo, acompanhada até o estorno.

## E-mail

Contrato: `ProvedorEmail`, em `src/lib/email.ts`.

### O que já está pronto

- Redefinição de senha e avisos usam a mesma interface. O convite de um login
  da loja é entregue pelo administrador, porque o login não é um e-mail.
- "Esqueci minha senha" consulta a conta e envia depois da resposta: o tempo não
  revela se ela existe.
- Cada aviso tem um registro por destinatário (`EnvioNotificacao`). Quem já
  recebeu não recebe de novo quando outro falha.
- Os avisos levam `chaveIdempotencia`, igual em todas as repetições.
- O simulado é recusado em produção, porque grava links de senha em disco.

### O que falta no código

| Ponto | O que fazer |
| --- | --- |
| Adaptador | Implementar `ProvedorEmail` e registrá-lo em `provedorEmail()`. Credencial própria, só com permissão de envio. |
| Idempotência | Repassar `chaveIdempotencia` ao provedor. Sem suporte a isso, há uma janela pequena de repetição: se o processo cair entre o envio e a gravação, o e-mail sai de novo depois de 10 minutos. |
| Tempo limite | 10 s por mensagem. A reserva de envio dura 10 minutos. |
| Erro permanente | Hoje toda falha é tentada até 5 vezes. Endereço inválido deve parar na primeira. |
| Devoluções e reclamações | Receber por webhook assinado e parar de enviar ao endereço. |
| Senha e convite | Não têm repetição automática. O administrador gera outro link. |

### Requisitos do domínio

- SPF, DKIM e DMARC publicados antes do primeiro envio.
- Subdomínio próprio para mensagens transacionais.
- Rastreamento de cliques **desligado**: ele reescreve os links e exporia o token
  de senha ao provedor.
- Remetente que receba respostas ou indique o canal de suporte.

### Roteiro no sandbox

- [ ] Envio a endereços de teste do provedor: entregue, devolvido e reclamação.
- [ ] Credencial inválida: o fluxo da tela continua e o aviso fica pendente.
- [ ] Um destinatário com falha e outro com sucesso, seguidos de repetição.
- [ ] Link de senha chega sem alteração e funciona uma única vez.

## Antes de ligar em produção

- [ ] `PDV_PAGAMENTO_SIMULADO=false` e `PDV_EMAIL_PROVEDOR` diferente de
      `simulado`.
- [ ] `APP_ORIGIN` com o endereço público em HTTPS.
- [ ] Credenciais no cofre, com responsável e data de troca definidos.
- [ ] Alertas para webhook recusado, evento com erro e falha de envio.
- [ ] Contrato de tratamento de dados com cada fornecedor.
