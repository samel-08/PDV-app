## ADDED Requirements

### Requirement: Instalação versionada e segura
O instalador PostgreSQL MUST aplicar o schema v4 numa única transação somente em schema vazio e MUST conferir os checksums do manifesto antes de alterar o banco.

#### Scenario: Banco com tabelas desconhecidas
- **WHEN** `db:init` encontra tabelas sem o marcador `_PdvSchema`
- **THEN** a instalação é recusada e nada é alterado

#### Scenario: Reexecução
- **WHEN** `db:init` roda num banco já instalado na v4
- **THEN** responde `current` sem alterações

### Requirement: Transferência reconciliada
A transferência SQLite → PostgreSQL MUST rodar em uma transação, MUST ser simulada por padrão e MUST desfazer tudo se contagens ou somas monetárias divergirem.

#### Scenario: Simulação
- **WHEN** a transferência roda sem `--confirmar`
- **THEN** o relatório é produzido e nenhuma linha fica gravada no destino

#### Scenario: Destino com dados
- **WHEN** alguma tabela do destino já possui linhas
- **THEN** a transferência é recusada sem gravar nada

### Requirement: Isolamento e integridade no PostgreSQL
As regras de isolamento entre empresas, unicidade (número da venda, um caixa aberto) e chaves estrangeiras MUST valer igualmente no PostgreSQL.

#### Scenario: Segundo caixa aberto
- **WHEN** uma empresa com caixa aberto tenta abrir outro
- **THEN** o banco recusa pela restrição de unicidade parcial
