/** Consultas e cadastros do painel da plataforma. Nunca expõe hash de senha. */
import { z } from "zod";
import { coreDb } from "@/lib/db-core";
import { AccessError } from "@/lib/tenant-context";
import { registrarAuditoria, type Ator } from "@/lib/plataforma/auditoria";
import { configLicencaAtual } from "@/lib/plataforma/configuracao";
import {
  avaliarLicenca,
  DIA_MS,
  fimDoDia,
} from "@/lib/plataforma/licenca-regras";
import { simulacaoHabilitada } from "@/lib/plataforma/cobranca/simulado";
import {
  prepareProvision,
  provisionInTransaction,
} from "@/lib/plataforma/provisionamento";

const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || null);

export const novaEmpresaSchema = z.object({
  nome: z.string().trim().min(2).max(120),
  cnpj: textoOpcional(18),
  email: textoOpcional(254),
  telefone: textoOpcional(30),
  adminNome: z.string().trim().min(2).max(120),
  adminEmail: z.string().trim().min(3).max(254),
  adminSenha: z.string().min(12).max(256),
  planoId: z.string().min(1).max(64),
  diasIniciais: z.number().int().min(1).max(366).optional(),
});

export const novoPlanoSchema = z.object({
  nome: z.string().trim().min(2).max(80),
  descricao: textoOpcional(300),
  duracaoDias: z.number().int().min(1).max(366),
  /** Mensalidade de referência em centavos; nula = checkout do lojista indisponível. */
  valorCentavos: z.number().int().min(100).max(1_000_000).nullable().optional(),
});

export const editarPlanoSchema = z
  .object({
    valorCentavos: z.number().int().min(100).max(1_000_000).nullable().optional(),
    ativo: z.boolean().optional(),
  })
  .refine((v) => v.valorCentavos !== undefined || v.ativo !== undefined, {
    message: "Nada para alterar.",
  });

function ultimaLicenca() {
  return {
    orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
    take: 1,
    include: { plano: { select: { id: true, nome: true, duracaoDias: true } } },
  };
}

export async function listarEmpresas(agora = new Date()) {
  const config = await configLicencaAtual();
  const empresas = await coreDb.empresa.findMany({
    orderBy: { nome: "asc" },
    include: {
      licencas: ultimaLicenca(),
      _count: { select: { usuarios: true } },
    },
  });
  return empresas.map((empresa) => {
    const licenca = empresa.licencas[0] ?? null;
    return {
      id: empresa.id,
      nome: empresa.nome,
      cnpj: empresa.cnpj,
      status: empresa.status,
      createdAt: empresa.createdAt,
      usuarios: empresa._count.usuarios,
      plano: licenca?.plano ?? null,
      licencaStatus: licenca?.status ?? null,
      situacao: avaliarLicenca(
        licenca && { ...licenca, planoNome: licenca.plano.nome },
        agora,
        config,
      ),
    };
  });
}

export async function detalharEmpresa(id: string, agora = new Date()) {
  const empresa = await coreDb.empresa.findUnique({
    where: { id },
    include: {
      licencas: ultimaLicenca(),
      usuarios: {
        orderBy: { createdAt: "asc" },
        select: {
          cargo: true,
          ativo: true,
          usuario: { select: { id: true, nome: true, email: true, status: true } },
        },
      },
      cobrancas: {
        orderBy: { createdAt: "desc" },
        take: 30,
        include: { plano: { select: { nome: true } } },
      },
      auditLogs: {
        orderBy: { createdAt: "desc" },
        take: 50,
        select: {
          id: true,
          acao: true,
          createdByRole: true,
          detalhes: true,
          createdAt: true,
          usuario: { select: { nome: true } },
        },
      },
    },
  });
  if (!empresa) throw new AccessError("Empresa não encontrada.", 404);
  const licenca = empresa.licencas[0] ?? null;
  return {
    id: empresa.id,
    nome: empresa.nome,
    cnpj: empresa.cnpj,
    email: empresa.email,
    telefone: empresa.telefone,
    status: empresa.status,
    createdAt: empresa.createdAt,
    licenca: licenca && {
      id: licenca.id,
      status: licenca.status,
      inicioEm: licenca.inicioEm,
      expiraEm: licenca.expiraEm,
      motivoBloqueio: licenca.motivoBloqueio,
      plano: licenca.plano,
    },
    situacao: avaliarLicenca(
      licenca && { ...licenca, planoNome: licenca.plano.nome },
      agora,
      await configLicencaAtual(),
    ),
    usuarios: empresa.usuarios.map((v) => ({ ...v.usuario, cargo: v.cargo, vinculoAtivo: v.ativo })),
    cobrancas: empresa.cobrancas.map((c) => ({
      id: c.id,
      provider: c.provider,
      providerRef: c.providerRef,
      valor: c.valor.toFixed(2),
      status: c.status,
      vencimento: c.vencimento,
      pagoEm: c.pagoEm,
      createdAt: c.createdAt,
      plano: c.plano.nome,
    })),
    auditoria: empresa.auditLogs.map((a) => ({
      id: a.id,
      acao: a.acao,
      papel: a.createdByRole,
      autor: a.usuario?.nome ?? null,
      detalhes: a.detalhes,
      createdAt: a.createdAt,
    })),
    simulacaoPagamento: simulacaoHabilitada(),
  };
}

/** Empresa nova, administrador da loja e licença inicial numa única transação. */
export async function criarEmpresa(
  ator: Ator,
  entrada: z.infer<typeof novaEmpresaSchema>,
  agora = new Date(),
) {
  const preparado = await prepareProvision({
    empresaNome: entrada.nome,
    nome: entrada.adminNome,
    email: entrada.adminEmail,
    password: entrada.adminSenha,
    cargo: "ADMINISTRADOR",
  }).catch((error: Error) => {
    throw new AccessError(error.message, 400);
  });
  return coreDb.$transaction(async (tx) => {
    const plano = await tx.plano.findUnique({ where: { id: entrada.planoId } });
    if (!plano || !plano.ativo)
      throw new AccessError("Plano não encontrado ou inativo.", 404);
    if (await tx.usuario.findUnique({ where: { email: preparado.email } }))
      throw new AccessError("Este login já está em uso.", 409);
    const conta = await provisionInTransaction(tx, preparado);
    await tx.empresa.update({
      where: { id: conta.empresaId },
      data: { cnpj: entrada.cnpj, email: entrada.email, telefone: entrada.telefone },
    });
    const dias = entrada.diasIniciais ?? plano.duracaoDias;
    const licenca = await tx.licencaEmpresa.create({
      data: {
        empresaId: conta.empresaId,
        planoId: plano.id,
        inicioEm: agora,
        expiraEm: fimDoDia(new Date(agora.getTime() + dias * DIA_MS)),
      },
    });
    await registrarAuditoria(tx, ator, {
      acao: "EMPRESA_CRIADA",
      empresaId: conta.empresaId,
      entidade: "Empresa",
      entidadeId: conta.empresaId,
      detalhes: {
        nome: entrada.nome,
        administrador: preparado.email,
        plano: plano.nome,
        dias,
        expiraEm: licenca.expiraEm,
      },
    });
    return { empresaId: conta.empresaId, usuarioId: conta.usuarioId };
  });
}

export function listarPlanos() {
  return coreDb.plano.findMany({
    orderBy: [{ ativo: "desc" }, { nome: "asc" }],
    include: { _count: { select: { licencas: true } } },
  });
}

export async function criarPlano(ator: Ator, entrada: z.infer<typeof novoPlanoSchema>) {
  return coreDb.$transaction(async (tx) => {
    const plano = await tx.plano.create({ data: entrada });
    await registrarAuditoria(tx, ator, {
      acao: "PLANO_CRIADO",
      entidade: "Plano",
      entidadeId: plano.id,
      detalhes: {
        nome: plano.nome,
        duracaoDias: plano.duracaoDias,
        valorCentavos: plano.valorCentavos,
      },
    });
    return plano;
  });
}

/** Preço e disponibilidade do plano. Cobranças já emitidas mantêm o próprio valor. */
export async function editarPlano(
  ator: Ator,
  planoId: string,
  entrada: z.infer<typeof editarPlanoSchema>,
) {
  return coreDb.$transaction(async (tx) => {
    const antes = await tx.plano.findUnique({ where: { id: planoId } });
    if (!antes) throw new AccessError("Plano não encontrado.", 404);
    const plano = await tx.plano.update({ where: { id: planoId }, data: entrada });
    await registrarAuditoria(tx, ator, {
      acao: "PLANO_ALTERADO",
      entidade: "Plano",
      entidadeId: plano.id,
      detalhes: {
        antes: { valorCentavos: antes.valorCentavos, ativo: antes.ativo },
        depois: { valorCentavos: plano.valorCentavos, ativo: plano.ativo },
      },
    });
    return plano;
  });
}
