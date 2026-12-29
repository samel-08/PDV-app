## Decisões

1. **Expandir agora, contrair depois.** Os reais continuam gravados até a v7. É o que permite voltar para a v5 sem restaurar backup.
2. **Gatilhos em vez de confiança no aplicativo.** Gravação só em reais preenche os centavos; gravação divergente é recusada. Cobre a v5, scripts e correções manuais.
3. **Ler reais é erro de compilação.** O cliente Prisma omite as colunas antigas.
4. **Histórico convertido, não recalculado.** A conferência compara a base com ela mesma, antes e depois. Divergências antigas bloqueiam e exigem aceite explícito.
5. **Inteiro de 32 bits.** Cobre R$ 21 milhões por valor e evita `BigInt` no JSON. O produto preço × quantidade usa `BigInt` internamente.
6. **Quantidades em `Float` de 3 casas.** São normalizadas a cada movimentação. Milésimos inteiros ficam para outra etapa.
7. **Trava por linha portável.** Uma atualização sem efeito trava o produto, em ordem fixa de id, para não haver bloqueio mútuo. A baixa é calculada depois da trava.
8. **Fila no SQLite.** O Prisma espera a trava do arquivo ocupando as threads de que a transação em andamento precisa. A fila por processo evita isso. No teste com 12 vendas simultâneas, o tempo caiu de 12 s, com recusas, para menos de 1 s, sem recusas.
9. **Código da loja no login.** Derivado do id da empresa por hash. A alternativa, login único por empresa com seleção de loja na entrada, exigiria mudar a tela de login e todas as contas.
10. **E-mail recusado como login novo.** Um e-mail é global: aceitá-lo obrigaria a revelar o conflito ou a fingir um cadastro. A recusa vale para qualquer e-mail, exista ou não.
11. **Envio com reserva.** Uma linha por aviso e destinatário, com reserva de 10 minutos e chave de idempotência para o provedor.
12. **Conflito pelo saldo lido, não por versão.** Toda venda atualiza `updatedAt`. Usá-lo como versão recusaria a troca de preço de um produto que está vendendo. Se o saldo voltou ao valor lido, gravar por cima não perde nada.
13. **Quem criou o login decide quem cuida dele.** É a única regra que não precisa olhar outras empresas. Contar vínculos, como antes, revelava a resposta. O custo: em contas com e-mail, a loja não muda mais o nome nem vê o link de senha.
14. **Login da loja só abre a própria loja.** Assim, definir a senha dele nunca dá acesso a outra empresa, mesmo com um vínculo criado à mão no banco.
15. **Planilha ambígua é resolvida pela própria planilha.** Um `12,90` no arquivo mostra que `1.500` é milhar. Sem essa evidência, a linha é recusada.

## Riscos e limitações

- Durante a migração no PostgreSQL, as tabelas monetárias ficam travadas. O tempo com grande volume não foi medido.
- O readiness da v5 responde 503 num banco v6. Para voltar por completo, use `db:centavos:reverter`.
- A fila do SQLite vale por processo. Dois processos no mesmo arquivo ainda podem ter recusas, sem corromper dados.
- Funcionários criados pela loja não recuperam a senha sozinhos por e-mail; o administrador gera o link. Contas existentes com e-mail continuam como estavam.
- Avisos com envio parcial antes da v6 podem ser repetidos uma vez, porque não havia registro por destinatário.
- Se o processo cair entre o envio e a gravação, o e-mail pode sair duas vezes, a menos que o provedor use a chave de idempotência.
