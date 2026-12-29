# Valores operacionais em centavos inteiros (schema v6)

Situação: **implementado e validado em bancos descartáveis; não aplicado em
nenhum banco real.** Antes do primeiro cliente, faça o ensaio com uma cópia da
base dele (veja [Como atualizar](#como-atualizar)).

A v6 é a etapa de **expansão**: os centavos entram ao lado dos reais. A remoção
das colunas antigas fica para a v7, depois de um ciclo estável em produção.

## O que mudou

| Em centavos inteiros (`*Centavos`) | Continua como estava |
| --- | --- |
| `Produto`: custo e venda | Quantidades e estoque: `Float` normalizado a 3 casas (kg) |
| `CaixaSessao`: valor inicial, esperado, informado e diferença | `markupPercent` (percentual) |
| `Venda`: total, recebido e troco | Mensalidade (já estava em centavos) |
| `ItensVenda`: preço, custo e subtotal | Contrato das APIs: continuam em reais |
| `PagamentoVenda.valor` e `MovimentacaoCaixa.valor` | |

- O aplicativo **lê só os centavos** e grava os dois formatos. O cliente Prisma
  omite as colunas em reais, então ler `venda.total` é erro de compilação.
- Gatilhos no banco mantêm os dois formatos iguais. Se só os reais forem
  gravados (é o que a v5 faz), os centavos são preenchidos. Se os dois vierem
  diferentes, a gravação é recusada.
- Toda conversão e todo arredondamento ficam em `src/lib/dinheiro.ts`.

O sistema não tem recurso de desconto. Se for criado, deve usar o mesmo módulo.

## Regras de cálculo

1. **Preço unitário** em centavos por unidade de medida.
2. **Subtotal do item:** preço em centavos × quantidade em milésimos, com meio
   centavo para cima, em aritmética inteira. Ex.: 0,305 kg a R$ 32,90 = 10,0345,
   que vira R$ 10,03.
3. **Total** = soma dos subtotais. **Recebido** = soma dos pagamentos.
   **Troco** = recebido − total, e só pode sair de dinheiro.
4. **Lucro** = subtotal gravado − custo × quantidade, com a mesma regra. Pode
   diferir em até 1 centavo por item do que a v5 mostrava.
5. **O histórico não é recalculado.** Cada valor gravado é convertido. O
   comprovante já impresso continua batendo com o banco.
6. **Entrada:** no máximo duas casas. Texto ambíguo, como `1,005`, é recusado.
   Planilhas aceitam mais casas e arredondam meio centavo para cima. A regra
   completa está em [Como o sistema lê números](entrada-de-numeros.md).

**Diferença em relação à v5:** só no meio centavo exato, em que o ponto
flutuante às vezes arredondava para baixo. Em 200 mil cestas aleatórias, todas
as diferenças foram desse tipo, de 1 centavo (`tests/dinheiro.test.ts`).

**Limite:** cada valor vai até R$ 21.474.836,47 (inteiro de 32 bits). Entradas
param em R$ 9.999.999,99, e uma venda acima do limite é recusada. Somas de
relatório passam desse valor sem erro.

## Conferência da migração

A mesma conferência roda antes e depois da conversão, na mesma transação. A
migração só é confirmada se os dois resultados forem idênticos:

- linhas e somas de cada campo, por empresa;
- total da venda = soma dos itens;
- recebido = soma dos pagamentos = total + troco;
- saldo esperado do caixa = soma das movimentações, e diferença = informado −
  esperado.

**Problemas que a base já tinha** (fração de centavo, venda que não fecha)
bloqueiam a atualização e são listados com o id. Nada é corrigido sozinho.
Depois de revisar a lista, há dois caminhos: corrigir o registro ou repetir com
`PDV_V6_ACEITAR_DIVERGENCIAS=true`. O aceite mantém os reais originais e registra
as divergências no relatório.

**Valor que não cabe em centavos** sempre bloqueia, mesmo com o aceite.

## Como atualizar

Ensaie primeiro numa cópia da base.

1. Confira sem alterar nada, com o código novo e a base ainda na v5:
   `npm run db:centavos:conferir`. O relatório sai em `work/`.
2. Pare o aplicativo.
3. Backup: no PostgreSQL, `pg_dump` (obrigatório, não é automático). No SQLite, o
   instalador cria `backups/antes-v6-*.db`.
4. `npm run db:init`. No PostgreSQL as tabelas monetárias ficam travadas durante
   a conversão, que tem limite de 10 minutos. Se passar disso, tudo é desfeito.
5. Guarde o relatório `reconciliacao-v6-*.json`.
6. Suba o aplicativo novo e confira `/api/health/ready`, uma venda e o
   fechamento de um caixa.
7. Recarregue todas as abas abertas. Numa aba antiga, o carrinho ainda transforma
   `1,5` em 15, sem que o servidor perceba, e salvar um produto é recusado.

Links de senha e convites gerados pela loja antes da atualização deixam de valer.
Para quem ainda não tinha criado a senha, cadastre um login da loja ou use a
[recuperação de acesso](recuperacao-de-acesso.md).

O aplicativo v6 não funciona num banco v5. Atualize o banco antes de subir a
versão nova.

## Como voltar atrás

| Situação | O que fazer |
| --- | --- |
| Falha durante a migração | Nada: a transação desfaz tudo. |
| Voltar o aplicativo e o banco | Pare o aplicativo, faça o backup e rode `npm run db:centavos:reverter -- --confirmar` **com o código v6**. Depois publique a v5. As vendas feitas na v6 são mantidas. |
| Voltar só o aplicativo, em emergência | A v5 vende normalmente num banco v6. O `/api/health/ready` dela responde 503, porque espera o marcador v5. |
| Restaurar o backup | Última opção: perde o que foi vendido depois dele. |

`db:centavos:reverter` também apaga `EnvioNotificacao`, o controle de quem já
recebeu cada aviso por e-mail.

Com a v5 no ar, voltam também os problemas corrigidos no aplicativo: editar um
produto pode apagar vendas simultâneas, e o carrinho lê `1,5` como 15.

## Validação

Feita em 28/12/2026, com SQLite e PostgreSQL 17.6 local e descartável.

| Verificação | Onde |
| --- | --- |
| Conversão, arredondamento e comparação com o cálculo antigo | `tests/dinheiro.test.ts` |
| Quantidades, preços e planilhas (`.xlsx`, `.xls` e CSV) | `tests/entradas.test.ts` |
| Migração v2 a v5 → v6 (SQLite) e v4/v5 → v6 (PostgreSQL) | `tests/operational/migration.test.ts`, `tests/postgres/instalador.test.ts` |
| Valores-limite, bloqueio, aceite, gatilhos, rollback | `tests/operational/centavos.test.ts`, `tests/postgres/centavos.test.ts` |
| Backup e restauração (`VACUUM INTO`; `pg_dump`/`pg_restore`) | Os mesmos arquivos |
| Duas instâncias migrando ao mesmo tempo (PostgreSQL) | `tests/postgres/centavos.test.ts` |
| Combinações de pagamento e concorrência de venda, estoque e caixa | `tests/operational/operacao.test.ts` |
| Código real da v5 vendendo num banco v6, nos dois bancos | Ensaio manual no commit `10bbd36`: 25 vendas em cada, sem divergência |

**Não validado:** base real de cliente e tempo de migração com muito volume.

## Próxima etapa (v7)

Remover as colunas em reais e os gatilhos, depois de um ciclo estável em
produção. A partir daí, voltar atrás só com o backup. Quantidades em milésimos
inteiros podem entrar na mesma etapa.
