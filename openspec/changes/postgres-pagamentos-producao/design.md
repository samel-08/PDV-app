## Decisões

1. **Um schema canônico.** `prisma/schema.prisma` (SQLite) gera `prisma/postgresql/schema.prisma`; a única diferença intencional é `CobrancaLicenca.valor DECIMAL(12,2)`. O cliente Prisma é gerado para um provedor por vez (`scripts/db/prisma-generate.mjs`).
2. **Versão lógica compartilhada (v4).** `_PdvSchema` nos dois bancos; o readiness confere a versão. PostgreSQL começa na v4 (instalação nova apenas); próximas versões serão incrementos no manifesto.
3. **Instalação só em schema vazio**, transação única e advisory lock; nunca altera um banco com tabelas sem marcador.
4. **Transferência em uma transação**, simulação por padrão, reconciliação (contagens, somas em centavos por empresa, sequência de vendas) antes do commit; dados efêmeros (sessões, tokens, throttle) não migram.
5. **Dinheiro**: mensalidade em centavos/DECIMAL; operação em Float normalizado ao centavo na entrada e nos cálculos. Migração para centavos inteiros fica para a v5.
6. **Concorrência portável**: atualizações condicionais (`updateMany` com o estado esperado) funcionam como trava de linha no PostgreSQL READ COMMITTED e são inofensivas no SQLite; nenhuma SQL específica de provedor na aplicação.
7. **Licença só por evento do provedor.** Checkout e polling não alteram estado; o simulador do lojista emite eventos pelo mesmo caminho do webhook e só existe com `PDV_PAGAMENTO_SIMULADO=true` (readiness falha em produção com ele ligado).
8. **Fachada estreita** `assinatura-lojista.ts`: única porta da camada da plataforma para rotas de empresa, sempre com o `empresaId` da sessão.

## Riscos

- Validação PostgreSQL feita no servidor local do `prisma dev` (PGlite), que serializa transações: repetir `test:postgres` num PostgreSQL real antes do deploy.
- Sem provedor real: o mapeamento de eventos de um provedor específico ainda precisa de testes no sandbox dele.
