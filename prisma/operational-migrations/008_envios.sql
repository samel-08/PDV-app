-- v6: entrega de cada aviso registrada por destinatário. Somente acréscimos.
CREATE TABLE "EnvioNotificacao" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "notificacaoId" TEXT NOT NULL,
    "destinatario" TEXT NOT NULL,
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "reservadoAte" DATETIME,
    "enviadoEm" DATETIME,
    "ultimoErro" TEXT,
    "criadoEm" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EnvioNotificacao_notificacaoId_fkey" FOREIGN KEY ("notificacaoId") REFERENCES "NotificacaoEmpresa" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "EnvioNotificacao_notificacaoId_destinatario_key" ON "EnvioNotificacao"("notificacaoId", "destinatario");
