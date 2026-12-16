/** Provisiona a conta do painel da plataforma (SUPER_ADMIN). Sem senha padrão. */
import { PrismaClient } from "@prisma/client";
import { provisionSuperAdmin } from "./provision";

const db = new PrismaClient();
async function main() {
  const result = await provisionSuperAdmin(db, {
    nome: process.env.ADMIN_NAME ?? "",
    email: process.env.ADMIN_LOGIN ?? "",
    password: process.env.ADMIN_PASSWORD ?? "",
    resetExisting: process.env.ADMIN_RESET_EXISTING === "true",
  });
  console.log(
    result.created
      ? `Administrador da plataforma criado: ${result.email}`
      : result.reset
        ? `Senha redefinida e sessões do painel revogadas: ${result.email}`
        : `Administrador já existia e foi preservado: ${result.email}`,
  );
  console.log("Painel: /admin. Remova ADMIN_PASSWORD do .env após o uso.");
}
main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : "Falha no provisionamento");
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
