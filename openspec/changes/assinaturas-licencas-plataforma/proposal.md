## Why

O PDV multiempresa precisa ser vendido por assinatura mensal. Faltavam: vínculo de plano e licença às empresas, restrição operacional por vencimento aplicada no servidor, uma área administrativa da plataforma separada das lojas e a preparação para receber pagamentos de um provedor sem acoplar o código a ele.

## What Changes

- Licenças por empresa com estados ativa, a vencer, em tolerância, vencida, suspensa e cancelada; aviso e tolerância configuráveis.
- Restrição operacional no `tenantRoute`: escritas recusadas com `402 LICENCA_RESTRITA`, exceto fechar caixa e sair; leituras e exportação liberadas.
- Exportação CSV de vendas para o lojista levar seus dados.
- Painel `/admin` para SUPER_ADMIN, com login, cookie, audiência JWT e sessão revogável próprios; empresas, planos e ações de licença auditadas.
- Interface `ProvedorCobranca` e provedor `SIMULADO`; webhook autenticado e idempotente que renova a licença.
- Migração versionada v3 (tabela `SessaoAdmin`) com atualização incremental a partir da v2.
- Correção: checksum das migrações normaliza CRLF (falhava em checkouts Windows).

## Capabilities

### New Capabilities

- `licencas-empresa`: situação da assinatura e restrição operacional no servidor.
- `painel-plataforma`: administração global separada das lojas.
- `cobranca-mensalidade`: cobrança da mensalidade independente do provedor.

### Modified Capabilities

- Nenhuma capability OpenSpec anterior.

## Impact

- Schema: nova tabela `SessaoAdmin`; modelos `Plano`, `LicencaEmpresa`, `CobrancaLicenca`, `WebhookEvent` e `AuditLog` reaproveitados sem novas colunas.
- Instalações existentes precisam executar `npm run db:init` (ou `demo:setup`) para atualizar para a v3.
- Nenhuma alteração em vendas, estoque, caixa ou pagamentos das vendas além da restrição por licença.
- Sem dependências novas e sem serviços externos.
