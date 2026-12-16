# Plano: valores operacionais em centavos inteiros (schema v6)

Situação: **planejado, não iniciado.** A versão 5 do schema foi usada nesta etapa
para a verificação em duas etapas, as notificações e a configuração da
plataforma; a migração monetária passa a ser a **v6**.

## Por que não foi feita agora

A migração muda ao mesmo tempo o banco de clientes reais (SQLite e PostgreSQL),
todo cálculo de venda, caixa e relatório e a interface que mostra esses valores.
Feita pela metade, ela é mais perigosa que o estado atual. A orientação foi não
começar sem poder terminar e validar com segurança, e o orçamento desta etapa
foi usado para concluir e testar usuários, recuperação de senha, avisos de
vencimento e segurança.

## Estado atual (o que já protege os valores)

- Campos operacionais em `Float` (double): `Produto.precoCusto`, `precoVenda`;
  `CaixaSessao.valorInicial`, `saldoFinalEsperado`, `saldoFinalInformado`,
  `diferenca`; `Venda.total`, `valorRecebido`, `troco`;
  `ItensVenda.precoUnitario`, `precoCustoSnapshot`, `subtotal`;
  `PagamentoVenda.valor`; `MovimentacaoCaixa.valor`.
- A mensalidade já está em centavos (`Plano.valorCentavos`,
  `CobrancaLicenca.valor` em `DECIMAL(12,2)` no PostgreSQL).
- Entrada validada ao centavo (`src/lib/validators.ts`); subtotal arredondado
  por item (`Math.round(preco * quantidade * 100) / 100`) e total acumulado com
  arredondamento a cada soma (`src/lib/vendas-service.ts`).
- A transferência para o PostgreSQL já reconcilia somas por empresa em centavos
  e aponta linhas fora de centavos exatos (`scripts/db/transferencia.ts`).

Riscos que continuam: somas de relatório em ponto flutuante arredondadas só no
fim, casos de meio centavo que dependem da representação binária, e
`double precision` no PostgreSQL.

## Escopo da v6

| Muda para inteiro (centavos) | Fica como está |
| --- | --- |
| Os 16 campos operacionais listados acima | Quantidades (`estoqueAtual`, `estoqueMinimo`, `ItensVenda.quantidade`, `MovimentacaoEstoque.quantidade`): `Float` normalizado a 3 casas (kg) |
| | `markupPercent` (percentual, não é dinheiro) |
| | Mensalidade (já em centavos) |

Quantidades por peso ficam fora: mudar para milésimos inteiros é outra
migração (proposta para a v7) e não é necessária para fechar os centavos.

## Regras de cálculo

1. **Preço unitário** em centavos por unidade de medida (R$/kg vira centavos/kg).
2. **Subtotal do item**: `qMil = round(quantidade × 1000)` (inteiro) e
   `subtotalCentavos = floor((precoCentavos × qMil + 500) / 1000)`, ou seja,
   meio centavo para cima, sem ponto flutuante no produto.
3. **Total da venda** = soma dos subtotais (inteiros, exata). **Recebido** =
   soma dos pagamentos; **troco** = recebido − total.
4. **Caixa e relatórios**: `SUM` em SQL sobre colunas inteiras; nada é
   arredondado depois da soma.
5. **Histórico nunca é recalculado**: cada valor gravado é convertido
   (`round(valor × 100)`), não refeito a partir de preço × quantidade. O cupom
   já impresso continua batendo com o banco.
6. **API e interface** continuam recebendo e mostrando reais. A conversão é
   feita na borda e lê o texto do número (`"12,34"` vira `1234`), sem
   multiplicar ponto flutuante.

## Migração (expandir, depois contrair)

**v6, expandir.** Executada numa transação, depois do backup automático
(`VACUUM INTO` no SQLite, `pg_dump` obrigatório antes no PostgreSQL):

1. Adiciona as colunas `*Centavos INTEGER` ao lado das atuais.
2. Preenche as novas colunas:
   - SQLite: `CAST(ROUND(valor * 100) AS INTEGER)`.
   - PostgreSQL: `(ROUND(valor::numeric, 2) * 100)::integer`. A conversão para
     `numeric` evita o `round()` de `double`, que arredonda o meio para o par.
3. **Reconciliação, que bloqueia a migração se falhar:**
   - Nenhum valor fora de centavos exatos (`|v × 100 − round(v × 100)| > 1e-6`).
     Se houver, a migração para e lista as linhas, que são corrigidas à mão
     antes.
   - Por venda: `totalCentavos = Σ subtotalCentavos` e
     `valorRecebido = Σ pagamentos = total + troco` (regra atual de
     `src/lib/vendas-service.ts`).
   - Por empresa: contagens e somas antes e depois iguais ao centavo.
   - Por sessão de caixa: saldo esperado recalculado igual ao gravado.

   O resultado é salvo em `work/` como relatório.
4. A aplicação v6 lê só os centavos e **grava os dois formatos** (`Float` =
   centavos / 100), para permitir voltar atrás.

**v7, contrair.** Depois de um ciclo estável em produção, remove as colunas
`Float`.

## Rollback

- **Antes da v7:** voltar para a versão anterior da aplicação. Ela lê as colunas
  `Float`, que continuaram sendo gravadas. O banco não precisa voltar.
- **Falha durante a migração:** a transação desfaz tudo; o backup fica
  disponível.
- **Depois da v7:** só restaurando o backup. Por isso a contração espera o
  ciclo estável.

## Arquivos afetados (estimativa)

- Schema e migrações: `prisma/schema.prisma`, uma nova migração SQLite, um novo
  incremento PostgreSQL no manifesto e o gerador do schema PostgreSQL.
- Regras de negócio: `src/lib/vendas-service.ts`, as rotas de caixa,
  `src/lib/caixa-relatorio.ts`, `src/lib/dashboard-service.ts`,
  `src/lib/exportar-vendas.ts`, os importadores de produtos e
  `src/lib/validators.ts`.
- Interface: o cupom (`/print/venda/[id]`), PDV, produtos, caixa e histórico,
  na conversão de entrada e saída.
- Ferramentas: a transferência SQLite → PostgreSQL e a reconciliação.

## Validação exigida antes de concluir

- Testes de propriedade: cestas aleatórias com preços e pesos, comparando o
  cálculo novo com o atual. Toda diferença precisa ser explicada, só nos casos
  de meio centavo.
- Migração de bases de exemplo nos dois bancos, com valores-limite: 0,01,
  0,1 + 0,2, valores altos, `diferenca` negativa e vendas com vários pagamentos.
- `test:postgres` em PostgreSQL real, com concorrência no caixa e na venda.
- Rollback ensaiado: aplicação v5 sobre o banco já migrado para v6.
- Suítes completas, build e e2e.

Estimativa: 2 a 3 dias de desenvolvimento e validação, mais o ensaio com uma
cópia de base real antes do primeiro cliente.
