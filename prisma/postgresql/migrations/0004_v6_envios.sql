-- PDV Comércio — v6 para PostgreSQL: entrega de cada aviso registrada por
-- destinatário. Somente acréscimos.
CREATE TABLE "EnvioNotificacao" (
    "id" TEXT NOT NULL,
    "notificacaoId" TEXT NOT NULL,
    "destinatario" TEXT NOT NULL,
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "reservadoAte" TIMESTAMP(3),
    "enviadoEm" TIMESTAMP(3),
    "ultimoErro" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EnvioNotificacao_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "EnvioNotificacao_notificacaoId_destinatario_key" ON "EnvioNotificacao"("notificacaoId", "destinatario");
ALTER TABLE "EnvioNotificacao" ADD CONSTRAINT "EnvioNotificacao_notificacaoId_fkey" FOREIGN KEY ("notificacaoId") REFERENCES "NotificacaoEmpresa"("id") ON DELETE CASCADE ON UPDATE CASCADE;
