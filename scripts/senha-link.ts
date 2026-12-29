/**
 * Recuperação de acesso pela plataforma quando o link por e-mail não é possível:
 * mostra a conta para conferência e emite um link de senha de uso único.
 *
 *   npm run senha:link -- --login pessoa@exemplo.com
 *   npm run senha:link -- --login pessoa@exemplo.com --conta <código> --responsavel "Nome" --motivo "Chamado 123"
 *
 * Sem --conta, nada é gravado. O comando nunca define a senha, não cria conta nem
 * vínculo e não muda cargo ou bloqueio. Roteiro: docs/recuperacao-de-acesso.md.
 */
import { parseArgs } from "node:util";
import { contaParaRecuperacao, emitirLinkPeloTerminal } from "../src/lib/plataforma/senha-tokens";
import { coreDb } from "../src/lib/db-core";

/** Nomes vêm das lojas: sem caracteres de controle ou de direção, que alterariam a tela de quem confere. */
const limpo = (texto: string) => texto.replace(/\p{C}/gu, "?");
const data = (valor: Date | null) => (valor ? valor.toLocaleString("pt-BR") : "nunca");

async function main() {
  const { values } = parseArgs({
    options: {
      login: { type: "string" },
      conta: { type: "string" },
      responsavel: { type: "string" },
      motivo: { type: "string" },
    },
  });
  if (!values.login) throw new Error("Informe --login com o login exato da pessoa.");
  if (!values.conta) {
    const conta = await contaParaRecuperacao(values.login);
    console.log(`Nome:           ${limpo(conta.nome)}`);
    console.log(`Login:          ${limpo(conta.login)}`);
    console.log(`Situação:       ${conta.status}`);
    console.log(`Criada em:      ${data(conta.criadaEm)}`);
    console.log(`Último acesso:  ${data(conta.ultimoAcesso)}`);
    for (const e of conta.empresas)
      console.log(`Empresa:        ${limpo(e.nome)} (${e.id}), ${e.cargo}${e.ativa ? "" : ", sem acesso ativo"}`);
    if (conta.impedimento) throw new Error(conta.impedimento);
    if (conta.acessosAtivos > 1)
      console.log("Atenção:        com mais de um acesso ativo, a senha muda, mas o login continua recusado.");
    console.log("\nNada foi alterado. Confirme a identidade da pessoa e repita com:");
    console.log(`  --conta ${conta.id} --responsavel "Seu nome" --motivo "Número do chamado"`);
    return;
  }
  if (/^http:\/\/(?!localhost|127\.0\.0\.1)/.test(process.env.APP_ORIGIN?.trim() ?? ""))
    console.error("Atenção: APP_ORIGIN usa http. O link e a senha nova passam pela rede sem criptografia.");
  const { link, expiraEm } = await emitirLinkPeloTerminal(
    {
      login: values.login,
      conta: values.conta,
      responsavel: values.responsavel ?? "",
      motivo: values.motivo ?? "",
    },
    process.env.APP_ORIGIN?.trim() || null,
  );
  console.log(`Link de uso único, válido até ${data(expiraEm)}. Entregue só à própria pessoa:`);
  console.log(link);
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : "Falha ao gerar o link.");
    process.exitCode = 1;
  })
  .finally(() => coreDb.$disconnect());
