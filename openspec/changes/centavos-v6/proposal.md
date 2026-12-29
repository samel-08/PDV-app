## Why

Os valores de venda, caixa e estoque eram gravados em ponto flutuante. Somas e casos de meio centavo dependiam da representação binária, e operações simultâneas podiam perder baixas de estoque. A entrega anterior também deixou limitações: o cadastro de funcionários revelava logins de outras lojas, um aviso com falha era reenviado a todos e o autenticador não tinha QR Code.

## What Changes

- **Centavos inteiros (schema v6):** colunas `*Centavos` ao lado das atuais, em SQLite e PostgreSQL, com conferência na mesma transação e gatilhos que mantêm os dois formatos iguais.
- **Cálculo único:** `src/lib/dinheiro.ts` concentra conversão e arredondamento. As APIs continuam em reais.
- **Concorrência:** trava por produto, uma só venda por finalização e fila de transações no SQLite.
- **Volta para a v5:** comando que restaura o schema anterior sem perder vendas.
- **Logins por loja:** o login criado pela loja recebe o código dela. **BREAKING:** e-mail deixa de ser aceito como login de novos funcionários.
- **Leitura de números:** regra única para telas e planilhas. Texto ambíguo é recusado.
- **Edição de estoque:** saldo desatualizado é recusado. **BREAKING:** gravar saldo absoluto pela API exige `estoqueAnterior`.
- **Funcionários:** respostas sem sinais de outras empresas. **BREAKING:** a loja não renomeia nem recebe o link de senha de logins sem o código dela.
- **Recuperação de acesso:** link emitido pelo terminal, com conferência e auditoria.
- **Avisos:** envio controlado por destinatário.
- **QR Code** do autenticador, gerado no navegador.
- **Regras de cobrança** lidas sempre do banco, sem cache por processo.
- **Documentação:** integrações externas e plano de rotação de chaves.

Fora do escopo: remover as colunas em reais (v7), escolher ou integrar provedores reais e implementar a rotação de chaves.

## Capabilities

### New Capabilities

- `valores-monetarios`: representação, arredondamento e entrada de valores.
- `migracao-v6`: conversão, conferência, bloqueio e volta.
- `estoque-caixa-concorrentes`: garantias sob operações simultâneas.
- `acessos-e-avisos`: logins por loja, envio individual e QR Code.

## Impact

- Schema: SQLite `007` e `008`; PostgreSQL `0003` e `0004`.
- Todo o cálculo de venda, caixa, relatório, importação e exportação.
- Telas PDV, Caixa, Produtos, Funcionários e Segurança.
- Nova dependência: `qrcode-generator` (MIT, sem dependências próprias).
- O aplicativo v6 exige banco v6.
