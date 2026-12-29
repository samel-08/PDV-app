## 1. Schema e migração

- [x] 1.1 Colunas em centavos e gatilhos (SQLite 007, PostgreSQL 0003).
- [x] 1.2 Conferência antes e depois, bloqueio, aceite e relatório.
- [x] 1.3 `db:centavos:conferir` e `db:centavos:reverter`.
- [x] 1.4 Transferência SQLite → PostgreSQL reconciliada em centavos.

## 2. Aplicação

- [x] 2.1 Módulo único de dinheiro e quantidades.
- [x] 2.2 Vendas, pagamentos, troco, estoque, caixa, relatórios, importação e exportação.
- [x] 2.3 Telas PDV, Caixa e Produtos.
- [x] 2.4 Travas por produto, finalização única e fila no SQLite.

## 3. Limitações anteriores

- [x] 3.1 Logins com código da loja e respostas neutras.
- [x] 3.2 Envio por destinatário.
- [x] 3.3 QR Code do autenticador.
- [x] 3.4 Regras de cobrança sem cache.
- [x] 3.5 Plano de rotação de chaves (`docs/rotacao-chaves.md`).

## 4. Integrações externas

- [x] 4.1 Revisão das interfaces e requisitos (`docs/integracoes-externas.md`).
- [ ] 4.2 Escolha e contratação dos fornecedores: depende do responsável pelo produto.
- [ ] 4.3 Ajustes obrigatórios listados no documento, antes de um provedor real.

## 5. Validação

- [x] 5.1 Testes de cálculo, migração, backup, restauração e volta nos dois bancos.
- [x] 5.2 Concorrência e combinações de pagamento nos dois bancos.
- [x] 5.3 Ensaio com o código da v5 num banco v6.
- [ ] 5.4 Ensaio com cópia de base real, antes do primeiro cliente.

## 6. Correções da revisão do PR

- [x] 6.1 Regra única de leitura de números, em formulários e planilhas.
- [x] 6.2 Quantidade do carrinho preservada como digitada.
- [x] 6.3 Conflito de estoque detectado no cadastro e no ajuste.
- [x] 6.4 Gestão de funcionários sem sinais de outras empresas.
- [x] 6.5 Links de senha: administrador que perde o acesso, links antigos e tempo de resposta.
- [x] 6.6 Recuperação emergencial pelo terminal (`docs/recuperacao-de-acesso.md`).
- [x] 6.7 Importação: máscara do código, fórmula sem resultado e linha do CSV.

## 7. Correções da auditoria final

- [x] 7.1 Texto com extensão `.xls`, vírgula partida em CSV e unidade ou status desconhecido.
- [x] 7.2 Modo "atualizar" mantém o que não foi mapeado.
- [x] 7.3 Importação em lotes confirmados, na ordem de travas das vendas.
- [x] 7.4 Links e sessões sob concorrência; redefinição pelo terminal com cargo explícito e auditoria do painel.
- [ ] 7.5 Movimentação de estoque para cadastro, edição e importação: depende de decisão.
- [ ] 7.6 Fuso horário da loja no painel e no histórico, hoje o do servidor.

## 8. Etapa seguinte (v7)

- [ ] 8.1 Remover as colunas em reais e os gatilhos, depois de um ciclo estável.
- [ ] 8.2 Implementar a rotação de chaves.
