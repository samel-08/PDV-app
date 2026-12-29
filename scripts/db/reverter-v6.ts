/**
 * Volta o banco da v6 para a v5: remove gatilhos, colunas em centavos e a
 * tabela de envios, e restaura o marcador publicado. Não perde valores: a v6
 * grava reais e centavos juntos, e os gatilhos impedem que divirjam.
 *
 * Para voltar só o aplicativo isto não é obrigatório (a v5 grava num banco v6),
 * mas o health check da v5 só fica pronto com o marcador v5.
 */
import type { PrismaClient } from "@prisma/client";
import { provedorDaUrl } from "../../src/lib/db-provedor";
import { CAMPOS_MONETARIOS, sqlCentavos } from "./centavos";
import { backupFile, checksum, KNOWN_CHECKSUMS } from "./migrate";
import { CHECKSUMS_CONHECIDOS, manifestoPostgres, schemaDaUrl } from "./postgres";

export async function reverterV6(db: PrismaClient, url: string) {
  const postgres = provedorDaUrl(url) === "postgresql";
  const atual = postgres ? (await manifestoPostgres()).checksum : await checksum();
  const anterior = (postgres ? CHECKSUMS_CONHECIDOS : KNOWN_CHECKSUMS)[5];
  if (!postgres) await db.$executeRawUnsafe("PRAGMA foreign_keys = ON");
  const backup = postgres ? null : await backupFile(db, "antes-de-voltar-v5");
  await db.$transaction(
    async (tx) => {
      const executar = (sql: string) => tx.$executeRawUnsafe(sql);
      if (postgres) {
        const schema = schemaDaUrl(url);
        await tx.$executeRawUnsafe("SELECT pg_advisory_xact_lock(hashtext($1))", `pdv-schema:${schema}`);
        await executar(`SET LOCAL search_path TO "${schema}"`);
        await executar(
          `LOCK TABLE ${Object.keys(CAMPOS_MONETARIOS).map((t) => `"${t}"`).join(", ")} IN ACCESS EXCLUSIVE MODE`,
        );
      }
      const [marca] = await tx.$queryRawUnsafe<{ versao: number; checksum: string }[]>(
        'SELECT versao, checksum FROM "_PdvSchema" WHERE id = 1',
      );
      if (Number(marca?.versao) !== 6 || marca.checksum !== atual)
        throw new Error("Só um banco na v6 desta versão pode voltar para a v5. Nada foi alterado.");
      for (const [tabela, campos] of Object.entries(CAMPOS_MONETARIOS)) {
        for (const campo of Object.keys(campos)) {
          const [linha] = await tx.$queryRawUnsafe<{ n: unknown }[]>(
            `SELECT COUNT(*) AS n FROM "${tabela}" t WHERE t."${campo}Centavos" <> ${sqlCentavos(`t."${campo}"`, postgres ? "postgresql" : "sqlite")}`,
          );
          if (Number(linha.n) !== 0)
            throw new Error(`${tabela}.${campo}: reais e centavos divergem. Nada foi alterado.`);
        }
        if (postgres) {
          await executar(`DROP TRIGGER "${tabela}_centavos" ON "${tabela}"`);
          await executar(`DROP FUNCTION "${tabela}_centavos"()`);
        } else {
          await executar(`DROP TRIGGER "${tabela}_centavos_insert"`);
          await executar(`DROP TRIGGER "${tabela}_centavos_update"`);
        }
        for (const campo of Object.keys(campos))
          await executar(`ALTER TABLE "${tabela}" DROP COLUMN "${campo}Centavos"`);
      }
      await executar('DROP TABLE "EnvioNotificacao"');
      await executar(`UPDATE "_PdvSchema" SET "versao" = 5, "checksum" = '${anterior}' WHERE "id" = 1`);
    },
    { maxWait: 10_000, timeout: 10 * 60_000 },
  );
  return { backup };
}
