/**
 * Avisos internos de vencimento da assinatura (NotificacaoEmpresa) e envio por
 * e-mail dos pendentes. Trata só da mensalidade do PDV; nada aqui toca as
 * vendas das lojas.
 *
 * Deduplicação: cada aviso tem chave única por empresa (tipo + licença +
 * vencimento). Gerar de novo, inclusive em paralelo ou em várias instâncias,
 * não duplica: o índice único decide e a duplicata é ignorada.
 */
import { coreDb } from "@/lib/db-core";
import { enviarEmail, pareceEmail, provedorEmail, type MensagemEmail } from "@/lib/email";
import { lerConfigLicenca } from "@/lib/plataforma/configuracao";
import { avisoDeVencimento, DIA_MS, periodoDaLicenca } from "@/lib/plataforma/licenca-regras";
import { licencaAtual } from "@/lib/plataforma/licencas";

const PREFIXO = "LICENCA_";
export const MAX_TENTATIVAS_EMAIL = 5;
/** Avisos mais antigos que isto não vão mais por e-mail (a situação já mudou). */
const JANELA_EMAIL_MS = 7 * DIA_MS;
/** Depois disto, o envio de um processo que morreu no meio pode ser refeito. */
const RESERVA_MS = 10 * 60_000;

export async function gerarAvisosDaEmpresa(empresaId: string, agora = new Date()) {
  const [licenca, config] = await Promise.all([licencaAtual(coreDb, empresaId), lerConfigLicenca()]);
  const periodo = licenca ? periodoDaLicenca(licenca) : null;
  // A renovação muda o período: avisos pendentes do período anterior se resolvem.
  await coreDb.notificacaoEmpresa.updateMany({
    where: {
      empresaId,
      lidaEm: null,
      tipo: { startsWith: PREFIXO },
      ...(periodo ? { NOT: { chave: { endsWith: `:${periodo}` } } } : {}),
    },
    data: { lidaEm: agora },
  });
  const aviso = avisoDeVencimento(licenca, agora, config);
  if (!aviso) return null;
  try {
    await coreDb.notificacaoEmpresa.create({
      data: {
        empresaId,
        tipo: aviso.tipo,
        chave: aviso.chave,
        titulo: aviso.titulo,
        mensagem: aviso.mensagem,
        link: "/assinatura",
        criadaEm: agora,
      },
    });
    return { ...aviso, criado: true };
  } catch (error) {
    if ((error as { code?: string }).code !== "P2002") throw error;
    return { ...aviso, criado: false };
  }
}

function textoDoEmail(
  aviso: { titulo: string; mensagem: string },
  empresa: string,
  origemLinks: string | null,
) {
  return [
    `${empresa}: ${aviso.titulo}.`,
    "",
    aviso.mensagem,
    ...(origemLinks ? ["", `Pagar agora: ${origemLinks.replace(/\/+$/, "")}/assinatura`] : []),
    "",
    "Mensagem automática do PDV Comércio sobre a mensalidade do sistema.",
  ].join("\n");
}

/**
 * Envio individual: um registro por aviso e destinatário. Só envia quem reserva
 * o registro, e quem já recebeu nunca recebe de novo, mesmo que outro
 * destinatário do mesmo aviso tenha falhado. A reserva vence, para que a queda
 * de um processo não bloqueie o envio; o id do registro segue como chave de
 * idempotência para o provedor descartar a repetição nesse caso.
 */
async function enviarParaDestinatario(
  notificacaoId: string,
  destinatario: string,
  mensagem: Pick<MensagemEmail, "assunto" | "texto">,
): Promise<"ENVIADO" | "JA_ENVIADO" | "OCUPADO" | "FALHOU"> {
  const onde = { notificacaoId_destinatario: { notificacaoId, destinatario } };
  let envio = await coreDb.envioNotificacao.findUnique({ where: onde });
  if (!envio)
    try {
      envio = await coreDb.envioNotificacao.create({ data: { notificacaoId, destinatario } });
    } catch (error) {
      if ((error as { code?: string }).code !== "P2002") throw error;
      envio = await coreDb.envioNotificacao.findUniqueOrThrow({ where: onde });
    }
  if (envio.enviadoEm) return "JA_ENVIADO";
  const inicio = new Date();
  const reservadoAte = new Date(inicio.getTime() + RESERVA_MS);
  const { count } = await coreDb.envioNotificacao.updateMany({
    where: {
      id: envio.id,
      enviadoEm: null,
      tentativas: envio.tentativas,
      OR: [{ reservadoAte: null }, { reservadoAte: { lt: inicio } }],
    },
    data: { reservadoAte, tentativas: { increment: 1 } },
  });
  if (count !== 1) return "OCUPADO";
  const ok = await enviarEmail({
    ...mensagem,
    para: destinatario,
    categoria: "assinatura",
    chaveIdempotencia: `aviso-${envio.id}`,
  });
  await coreDb.envioNotificacao.updateMany({
    where: { id: envio.id, enviadoEm: null },
    data: ok
      ? { enviadoEm: new Date(), reservadoAte: null, ultimoErro: null }
      : { reservadoAte: null, ultimoErro: "FALHA_PROVEDOR" },
  });
  return ok ? "ENVIADO" : "FALHOU";
}

/**
 * Envia os avisos ainda não lidos aos administradores da empresa (logins que
 * são e-mail) e ao e-mail cadastrado da empresa. Cada rodada do aviso é
 * reservada antes do envio, com limite de tentativas; o controle de quem já
 * recebeu é por destinatário. Sem provedor configurado, nada é enviado.
 */
export async function enviarAvisosPendentes(
  agora = new Date(),
  origemLinks: string | null = process.env.APP_ORIGIN?.trim() || null,
) {
  if (!provedorEmail()) return { emailsEnviados: 0, falhas: 0, semProvedor: true };
  const pendentes = await coreDb.notificacaoEmpresa.findMany({
    where: {
      lidaEm: null,
      emailEnviadoEm: null,
      emailTentativas: { lt: MAX_TENTATIVAS_EMAIL },
      criadaEm: { gte: new Date(agora.getTime() - JANELA_EMAIL_MS) },
      empresa: { status: "ATIVA" },
    },
    orderBy: { criadaEm: "asc" },
    take: 200,
    include: {
      empresa: {
        select: {
          nome: true,
          email: true,
          usuarios: {
            where: { ativo: true, cargo: "ADMINISTRADOR", usuario: { status: "ATIVO", roleGlobal: null } },
            select: { usuario: { select: { email: true } } },
          },
        },
      },
    },
  });
  let emailsEnviados = 0;
  let falhas = 0;
  for (const aviso of pendentes) {
    const { count } = await coreDb.notificacaoEmpresa.updateMany({
      where: { id: aviso.id, emailEnviadoEm: null, emailTentativas: aviso.emailTentativas },
      data: { emailTentativas: { increment: 1 } },
    });
    if (count !== 1) continue;
    const destinatarios = [
      ...new Set(
        [...aviso.empresa.usuarios.map((v) => v.usuario.email), aviso.empresa.email ?? ""]
          .map((e) => e.trim().toLowerCase())
          .filter(pareceEmail),
      ),
    ];
    const mensagem = {
      assunto: `PDV Comércio: ${aviso.titulo}`,
      texto: textoDoEmail(aviso, aviso.empresa.nome, origemLinks),
    };
    let entregue = destinatarios.length > 0;
    for (const para of destinatarios) {
      const resultado = await enviarParaDestinatario(aviso.id, para, mensagem);
      if (resultado === "ENVIADO") emailsEnviados++;
      entregue &&= resultado === "ENVIADO" || resultado === "JA_ENVIADO";
    }
    if (entregue)
      await coreDb.notificacaoEmpresa.update({ where: { id: aviso.id }, data: { emailEnviadoEm: new Date() } });
    else falhas++;
  }
  return { emailsEnviados, falhas, semProvedor: false };
}

/**
 * Rotina periódica (npm run notificacoes:enviar): gera os avisos das empresas
 * com vencimento próximo ou passado e envia os e-mails pendentes.
 */
export async function processarAvisos(agora = new Date()) {
  const config = await lerConfigLicenca();
  const limite = new Date(agora.getTime() + (config.avisoDias + 1) * DIA_MS);
  const empresas = await coreDb.empresa.findMany({
    where: { status: "ATIVA", licencas: { some: { expiraEm: { lte: limite } } } },
    select: { id: true },
  });
  let avisosCriados = 0;
  for (const { id } of empresas) if ((await gerarAvisosDaEmpresa(id, agora))?.criado) avisosCriados++;
  return { empresasVerificadas: empresas.length, avisosCriados, ...(await enviarAvisosPendentes(agora)) };
}
