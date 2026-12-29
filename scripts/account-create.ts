import { PrismaClient } from "@prisma/client";
import { provision } from "./provision";
import type { Cargo } from "../src/lib/tenant-context";
const db = new PrismaClient();
const redefinir = process.env.ACCOUNT_RESET_EXISTING === "true";
const cargo = process.env.ACCOUNT_ROLE?.trim();
async function main() {
  // Numa conta que já existe, o padrão das contas novas poderia virar uma promoção.
  if (redefinir && !cargo)
    throw new Error("Informe ACCOUNT_ROLE com o cargo atual da pessoa. A redefinição não muda o cargo.");
  return provision(db, {
    empresaId: process.env.EMPRESA_ID,
    empresaNome: process.env.EMPRESA_NOME,
    nome: process.env.ACCOUNT_NAME?.trim() || "Administrador",
    email: process.env.ACCOUNT_LOGIN ?? "",
    password: process.env.ACCOUNT_PASSWORD ?? "",
    resetExisting: redefinir,
    cargo: (cargo || "ADMINISTRADOR") as Cargo,
  });
}
main()
  .then((result) =>
    console.log(
      `Conta preparada: ${result.nome}, ${result.email}. Empresa: ${result.empresaId}. ${redefinir ? "Senha atualizada e sessões antigas revogadas." : "Credenciais existentes preservadas."}`,
    ),
  )
  .catch((error) => {
    console.error(error instanceof Error ? error.message : "Falha");
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
