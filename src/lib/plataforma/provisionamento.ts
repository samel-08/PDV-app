/**
 * Provisionamento de empresas e contas. Usado pelo terminal (account:create,
 * admin:create) e pelo painel da plataforma; nunca por cadastro público.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { hashPassword } from "@/lib/password";
import { registrarAuditoria, SISTEMA } from "@/lib/plataforma/auditoria";
import { CARGOS, type Cargo } from "@/lib/tenant-context";

export type ProvisionInput = {
  empresaId?: string;
  empresaNome?: string;
  nome: string;
  email: string;
  password: string;
  cargo?: Cargo;
  resetExisting?: boolean;
};

export async function provision(db: PrismaClient, input: ProvisionInput) {
  const prepared = await prepareProvision(input);
  return db.$transaction((tx) => provisionInTransaction(tx, prepared));
}

function validarSenha(password: string) {
  if (password.length < 12 || password.length > 256)
    throw new Error("Informe login e senha de 12 a 256 caracteres.");
}

/** Valida e calcula o hash fora da transação (scrypt é lento de propósito). */
export async function prepareProvision(input: ProvisionInput) {
  const email = input.email.trim().toLowerCase();
  const requestedId = input.empresaId?.trim() || undefined;
  if (
    !email ||
    email.length > 254 ||
    /\s/.test(email) ||
    !input.nome.trim() ||
    input.password.length < 12 ||
    input.password.length > 256
  )
    throw new Error("Informe login e senha de 12 a 256 caracteres.");
  const cargo = input.cargo ?? "ADMINISTRADOR";
  if (!CARGOS.includes(cargo)) throw new Error("Cargo inválido.");
  const senhaHash = await hashPassword(input.password);
  // A senha em texto não segue adiante: só o hash entra na transação.
  return {
    empresaNome: input.empresaNome,
    nome: input.nome,
    resetExisting: input.resetExisting,
    email,
    requestedId,
    cargo,
    senhaHash,
  };
}

export async function provisionInTransaction(
  tx: Prisma.TransactionClient,
  prepared: Awaited<ReturnType<typeof prepareProvision>>,
) {
  const { email, requestedId, cargo, senhaHash } = prepared;
  const input = prepared;
  let empresa = requestedId
    ? await tx.empresa.findUnique({ where: { id: requestedId } })
    : null;
  const created = !empresa;
  if (!empresa) {
    if (!input.empresaNome?.trim() || cargo !== "ADMINISTRADOR")
      throw new Error(
        "Informe uma empresa existente ou o nome da nova empresa com administrador.",
      );
    empresa = await tx.empresa.create({
      data: {
        id: requestedId ?? randomUUID(),
        nome: input.empresaNome.trim(),
      },
    });
  }
  const existing = await tx.usuario.findUnique({
    where: { email },
    include: { empresas: true },
  });
  if (
    existing &&
    (!existing.empresas.some((link) => link.empresaId === empresa!.id) ||
      existing.empresas.some((link) => link.empresaId !== empresa!.id))
  ) {
    throw new Error(
      "Login já vinculado a outra empresa. Não há vinculação automática entre lojas.",
    );
  }
  if (input.resetExisting) {
    // Login digitado errado não pode criar outra conta, nem o cargo omitido
    // promover alguém: a transação é desfeita, inclusive a empresa.
    if (!existing)
      throw new Error("Nenhuma conta com este login. Nada foi criado; confira ACCOUNT_LOGIN.");
    const atual = existing.empresas.find((link) => link.empresaId === empresa!.id);
    // Um cargo antigo fora da lista não autentica: aí vale o informado.
    if (CARGOS.includes(atual?.cargo as Cargo) && atual?.cargo !== cargo)
      throw new Error(`O cargo atual é ${atual?.cargo}. Informe ACCOUNT_ROLE=${atual?.cargo}: a redefinição não muda o cargo.`);
  }
  const user = existing
    ? input.resetExisting
      ? await tx.usuario.update({
          where: { id: existing.id },
          data: {
            senhaHash,
            status: "ATIVO",
            roleGlobal: null,
          },
        })
      : existing
    : await tx.usuario.create({
        data: { nome: input.nome, email, senhaHash },
      });
  if (existing && input.resetExisting) {
    const sessoes = await tx.sessaoUsuario.updateMany({
      where: { usuarioId: existing.id, revogadaEm: null },
      data: { revogadaEm: new Date() },
    });
    await tx.tokenRedefinicaoSenha.deleteMany({ where: { usuarioId: existing.id, usadoEm: null } });
    await registrarAuditoria(tx, SISTEMA, {
      acao: "ACESSO_REDEFINIDO_TERMINAL",
      empresaId: empresa.id,
      entidade: "Usuario",
      entidadeId: existing.id,
      detalhes: {
        reativado: existing.status !== "ATIVO" || !existing.empresas.every((link) => link.ativo),
        sessoesEncerradas: sessoes.count,
      },
    });
  }
  await tx.usuarioEmpresa.upsert({
    where: {
      usuarioId_empresaId: { usuarioId: user.id, empresaId: empresa.id },
    },
    create: { usuarioId: user.id, empresaId: empresa.id, cargo },
    update: input.resetExisting ? { cargo, ativo: true } : {},
  });
  await tx.configSistema.upsert({
    where: { empresaId: empresa.id },
    create: { empresaId: empresa.id, nomeFantasia: empresa.nome },
    update: {},
  });
  await tx.configBalanca.upsert({
    where: { empresaId: empresa.id },
    create: { empresaId: empresa.id },
    update: {},
  });
  await tx.sequenciaVenda.upsert({
    where: { empresaId: empresa.id },
    create: { empresaId: empresa.id },
    update: {},
  });
  return {
    empresaId: empresa.id,
    usuarioId: user.id,
    nome: user.nome,
    email: user.email,
    created,
  };
}

/**
 * Conta da plataforma (SUPER_ADMIN), sem vínculo com empresa. Um login que já
 * pertence a uma loja nunca é promovido: as contas ficam separadas.
 */
export async function provisionSuperAdmin(
  db: PrismaClient,
  input: { nome: string; email: string; password: string; resetExisting?: boolean },
) {
  const email = input.email.trim().toLowerCase();
  if (!email || email.length > 254 || /\s/.test(email) || !input.nome.trim())
    throw new Error("Informe nome e login do administrador da plataforma.");
  validarSenha(input.password);
  const senhaHash = await hashPassword(input.password);
  return db.$transaction(async (tx) => {
    const existing = await tx.usuario.findUnique({
      where: { email },
      include: { empresas: true },
    });
    // Login digitado errado não pode criar outra conta com acesso ao painel.
    if (!existing && input.resetExisting)
      throw new Error("Nenhuma conta com este login. Nada foi criado; confira ADMIN_LOGIN.");
    if (existing?.empresas.length)
      throw new Error(
        "Este login pertence a uma loja. Use outro login para a plataforma.",
      );
    if (existing && existing.roleGlobal !== "SUPER_ADMIN" && !input.resetExisting)
      throw new Error("Login já existe. Use ADMIN_RESET_EXISTING=true para redefinir.");
    if (existing && !input.resetExisting)
      return { usuarioId: existing.id, email, created: false, reset: false };
    const user = existing
      ? await tx.usuario.update({
          where: { id: existing.id },
          data: { nome: input.nome.trim(), senhaHash, status: "ATIVO", roleGlobal: "SUPER_ADMIN" },
        })
      : await tx.usuario.create({
          data: { nome: input.nome.trim(), email, senhaHash, roleGlobal: "SUPER_ADMIN" },
        });
    if (existing) {
      await tx.sessaoAdmin.updateMany({
        where: { usuarioId: user.id, revogadaEm: null },
        data: { revogadaEm: new Date() },
      });
      // Recuperação pelo servidor: aparelho e códigos perdidos. A conta volta a
      // entrar só com a senha nova e cadastra a verificação em duas etapas de novo.
      await tx.codigoRecuperacaoAdmin.deleteMany({ where: { usuarioId: user.id } });
      await tx.segundoFatorAdmin.deleteMany({ where: { usuarioId: user.id } });
      await registrarAuditoria(tx, SISTEMA, { acao: "ADMIN_REDEFINIDO_TERMINAL", entidade: "Usuario", entidadeId: user.id });
    }
    return { usuarioId: user.id, email, created: !existing, reset: !!existing };
  });
}
