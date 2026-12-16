/**
 * Avisos de vencimento da assinatura: gera os avisos internos de todas as
 * empresas e envia por e-mail os pendentes.
 *
 *   npm run notificacoes:enviar
 *
 * Agende no servidor (cron ou timer do systemd), por exemplo a cada hora. É
 * seguro rodar em paralelo ou repetir: avisos têm chave única e cada envio é
 * reservado antes de sair. Sem PDV_EMAIL_PROVEDOR, apenas gera os avisos
 * internos (o lojista os vê no sino do sistema).
 */
import { processarAvisos } from "../src/lib/plataforma/notificacoes";
import { coreDb } from "../src/lib/db-core";

async function main() {
  const resultado = await processarAvisos();
  console.log(
    `Empresas verificadas: ${resultado.empresasVerificadas}; avisos novos: ${resultado.avisosCriados}; ` +
      (resultado.semProvedor
        ? "e-mail: nenhum provedor configurado (PDV_EMAIL_PROVEDOR)."
        : `e-mails enviados: ${resultado.emailsEnviados}; falhas: ${resultado.falhas}.`),
  );
}

main()
  .catch((error) => {
    console.error("Falha ao processar avisos:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => coreDb.$disconnect());
