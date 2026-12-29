# Plano de rotação de chaves

Situação: **planejado, não implementado.** Hoje, trocar `PDV_CHAVE_DADOS` torna
ilegível a verificação em duas etapas do painel, e cada conta precisa ser
redefinida pelo terminal.

## O que cada chave protege

| Chave | Uso | Efeito de trocar hoje |
| --- | --- | --- |
| `PDV_CHAVE_DADOS` | Cifra o segredo TOTP (AES-256-GCM) e gera os HMAC dos códigos de recuperação | O segundo fator para de funcionar em todas as contas do painel |
| `PDV_SESSION_SECRET` | Assina os cookies das lojas e do painel | Todos precisam entrar de novo; nada se perde |
| Segredo do webhook (futuro) | Autentica o provedor de pagamento | Eventos recusados até os dois lados coincidirem |
| Senha do banco e chaves de API (futuro) | Acesso a serviços | Indisponibilidade até atualizar o ambiente |

As senhas dos usuários usam hash próprio e não dependem de nenhuma delas.

## Solução para `PDV_CHAVE_DADOS`

**Chaveiro com identificador.** O ambiente passa a aceitar a chave atual e a
anterior:

```text
PDV_CHAVE_DADOS            chave atual, usada para gravar
PDV_CHAVE_DADOS_ANTERIOR   só para ler, durante a troca
```

- O segredo TOTP passa do formato `v1:iv:tag:dados` para
  `v2:<id da chave>:iv:tag:dados`. O id são os 8 primeiros caracteres do SHA-256
  de um valor derivado da chave, e não revela a chave.
- Leitura: `v2` escolhe a chave pelo id; `v1` tenta a atual e depois a anterior.
- Gravação: sempre `v2`, com a chave atual.
- O id do usuário continua como dado associado.

**Códigos de recuperação** são HMAC: não há como convertê-los sem o código
original. Durante a troca, a conferência aceita as duas chaves. No fim, os
códigos feitos com a chave antiga deixam de valer, e o painel pede a geração de
novos. Isso exige gravar o id da chave em `CodigoRecuperacaoAdmin`, com uma
migração pequena.

## Etapas

1. **Preparar.** Publicar a versão que lê `v1` e `v2` e grava `v2`, ainda com uma
   chave só. Esperar todas as instâncias atualizarem.
2. **Distribuir.** Gerar a chave nova. Configurar em todas as instâncias a nova
   como anterior e a velha como atual. Assim todas aprendem a ler a nova antes
   de alguém gravar com ela.
3. **Trocar.** Inverter: a nova vira atual e a velha vira anterior.
4. **Recifrar.** `npm run chaves:rotacionar` (a criar): percorre as contas,
   recifra uma por transação, com atualização condicionada ao valor lido, e
   registra na auditoria. Pode ser repetido.
5. **Avisar.** O painel mostra às contas com códigos antigos o pedido para gerar
   novos.
6. **Conferir.** O mesmo comando, em modo de verificação, conta o que ainda usa a
   chave velha. Só prosseguir com zero segredos.
7. **Encerrar.** Remover `PDV_CHAVE_DADOS_ANTERIOR` depois de 30 dias ou da
   expiração do último backup que dependa dela, o que vier depois. Guardar a
   chave velha no cofre pelo tempo de retenção dos backups.

**Voltar atrás:** até a etapa 6, basta inverter as duas variáveis. Depois da 7, é
preciso recuperar a chave velha no cofre.

**Backup restaurado:** traz segredos cifrados com a chave da época. Por isso cada
backup deve registrar o id da chave em uso, nunca a chave.

## Outras chaves

- **`PDV_SESSION_SECRET`:** a mesma ideia de atual e anterior evita derrubar as
  sessões. A anterior pode sair depois de 12 horas, a duração máxima da sessão
  das lojas. Em caso de vazamento, não usar a anterior: trocar de uma vez.
- **Webhook:** aceitar dois segredos durante a troca, se o provedor permitir.
- **Banco:** criar um segundo usuário, trocar o ambiente e remover o primeiro.

## Quando trocar

| Situação | Prazo |
| --- | --- |
| Rotina | Uma vez por ano |
| Saída de alguém com acesso ao cofre | Até 24 horas |
| Suspeita de vazamento | Imediato, sem período com duas chaves |

Se `PDV_CHAVE_DADOS` vazar **junto com o banco**, recifrar não basta: os segredos
TOTP já são conhecidos. Cada conta precisa cadastrar o autenticador de novo.

## Testes exigidos na implementação

- Ler `v1` e `v2` com a chave atual e com a anterior; recusar chave desconhecida.
- Recifrar com o login em andamento, sem perder o segredo nem aceitar o mesmo
  código duas vezes.
- Interromper e repetir o comando.
- Duas instâncias em etapas diferentes da troca.
- Restaurar um backup anterior à troca.

Estimativa: um dia de desenvolvimento e testes, com uma migração de schema.
