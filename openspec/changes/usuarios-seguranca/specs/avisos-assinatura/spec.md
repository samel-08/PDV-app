## ADDED Requirements

### Requirement: Avisos de vencimento sem duplicidade
O sistema MUST gerar avisos internos para a empresa: ANTECEDENCIA (de 1 até N dias civis antes do vencimento, N configurável), VENCIMENTO (no dia) e ATRASO (depois do vencimento), em dias civis de São Paulo. Cada aviso MUST ter chave única por empresa (tipo, licença e dia do vencimento), sem duplicar sob chamadas simultâneas. Uma renovação MUST iniciar novo ciclo e marcar como lidos os avisos não lidos do período anterior.

#### Scenario: Duas abas consultam os avisos ao mesmo tempo
- **WHEN** duas requisições simultâneas geram os avisos do mesmo dia
- **THEN** existe um único aviso daquele tipo para aquele vencimento

### Requirement: Acesso direto ao checkout
Avisos MUST aparecer para ADMINISTRADOR e GERENTE; somente o ADMINISTRADOR MUST receber o atalho para a tela de pagamento da assinatura.

#### Scenario: Gerente vê o aviso
- **WHEN** um GERENTE abre os avisos de uma licença vencendo
- **THEN** ele vê o aviso sem o link de pagamento

### Requirement: Regras de antecedência e tolerância configuráveis
O super admin MUST poder definir antecedência e tolerância (inteiros de 0 a 60) no painel; os valores MUST ser auditados, MUST prevalecer sobre as variáveis de ambiente e MUST valer na situação da licença, nos avisos e na renovação.

#### Scenario: Tolerância alterada no painel
- **WHEN** o super admin muda a tolerância de 0 para 5 dias
- **THEN** uma licença vencida há 2 dias passa a EM_TOLERANCIA e a loja deixa de ficar restrita

### Requirement: Envio futuro por e-mail
A rotina `notificacoes:enviar` MUST enviar cada aviso pendente aos administradores com login em formato de e-mail e ao e-mail da empresa, com no máximo 5 tentativas em até 7 dias, sem enviar o mesmo aviso em paralelo.

#### Scenario: Sem provedor de e-mail
- **WHEN** a rotina roda sem provedor configurado
- **THEN** os avisos internos são gerados e nenhum e-mail é enviado
