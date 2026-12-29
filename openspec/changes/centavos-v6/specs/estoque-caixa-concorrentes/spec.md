## ADDED Requirements

### Requirement: Estoque sob concorrência
Vendas e ajustes simultâneos MUST NOT perder movimentações nem vender além do saldo quando o estoque negativo não é permitido.

#### Scenario: Doze vendas para cinco unidades
- **WHEN** 12 vendas simultâneas disputam 5 unidades
- **THEN** 5 são concluídas, 7 são recusadas e o saldo é zero

### Requirement: Saldo absoluto sem apagar movimentações
Gravar um saldo absoluto MUST informar o saldo lido e MUST ser recusado, sem alterar nada, se ele tiver mudado.

#### Scenario: Cadastro aberto durante uma venda
- **WHEN** o cadastro é aberto com saldo 10, uma venda baixa 2,5 e o cadastro envia saldo 12
- **THEN** a resposta é 409 `ESTOQUE_ALTERADO` com o saldo 7,5, e o saldo continua 7,5

#### Scenario: Só o preço muda
- **WHEN** o mesmo cadastro envia só um preço novo depois da venda
- **THEN** o preço é salvo e o saldo não muda

### Requirement: Finalização única
Envios simultâneos com a mesma chave MUST gerar uma só venda.

#### Scenario: Clique repetido
- **WHEN** a mesma finalização chega 6 vezes em paralelo
- **THEN** todas recebem a mesma venda e há uma só baixa

### Requirement: Fechamento consistente
O saldo esperado MUST ser igual à soma das movimentações do caixa, mesmo com vendas, sangrias e reforços em andamento.

#### Scenario: Fechamento durante vendas
- **WHEN** o caixa é fechado junto com outras operações
- **THEN** o que entrou antes está no saldo e o restante é recusado

### Requirement: Relatório fiel da importação
O relatório da importação MUST contar só o que ficou gravado, e uma linha recusada MUST NOT desfazer as outras. Sem a coluna de estoque mapeada, importar MUST NOT fazer vendas simultâneas perderem baixas.

#### Scenario: Código cadastrado por outra pessoa no meio da importação
- **WHEN** um dos 10 códigos do arquivo é criado por outra sessão durante a gravação
- **THEN** o relatório mostra 9 criados e 1 ignorado, e os 9 estão no banco

#### Scenario: Banco ocupado no meio
- **WHEN** o banco fica ocupado além do limite depois do primeiro lote
- **THEN** o primeiro lote fica gravado, e as linhas restantes aparecem como não gravadas
