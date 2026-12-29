import { bancoOcupado, transacaoOperacional, type Transacao } from "@/lib/transacao";

const LOTE = 25;
const TENTATIVAS = 3;

type Gravacao<Linha, Resultado> = {
  /** Travas do lote, na mesma transação e antes de gravar. */
  travar?: (tx: Transacao, lote: Linha[]) => Promise<void>;
  gravar: (tx: Transacao, linha: Linha) => Promise<Resultado>;
  recusar: (linha: Linha, erro: { duplicada: boolean; mensagem: string }) => Resultado;
};

const codigoDoErro = (erro: unknown) => String((erro as { code?: unknown } | null)?.code ?? "");

/** Banco ocupado ou fora do ar: insistir nas outras linhas só repetiria a espera. */
const interrompe = (erro: unknown) => bancoOcupado(erro) || /^P1\d{3}$/.test(codigoDoErro(erro));

/**
 * Grava as linhas de uma importação em lotes, um resultado por linha, em ordem de
 * código: assim duas importações simultâneas esperam uma pela outra, sem impasse.
 *
 * Uma recusa do banco desfaz o lote inteiro (no PostgreSQL, a transação não pode
 * continuar depois do erro). Por isso nenhum resultado vale antes do commit, e o
 * lote recusado é refeito linha a linha: só a linha com problema fica de fora. Se o
 * banco estiver ocupado, o que já entrou fica, e as linhas restantes são recusadas.
 */
export async function gravarEmLotes<Linha extends { codigo: string }, Resultado>(
  arquivo: Linha[],
  { travar, gravar, recusar }: Gravacao<Linha, Resultado>,
): Promise<Resultado[]> {
  const linhas = [...arquivo].sort((a, b) => (a.codigo < b.codigo ? -1 : 1));
  const transacao = async (lote: Linha[]) => {
    for (let tentativa = 1; ; tentativa++)
      try {
        return await transacaoOperacional(async (tx) => {
          await travar?.(tx, lote);
          const resultados: Resultado[] = [];
          for (const linha of lote) resultados.push(await gravar(tx, linha));
          return resultados;
        });
      } catch (erro) {
        if (tentativa === TENTATIVAS || !bancoOcupado(erro)) throw erro;
        await new Promise((resolve) => setTimeout(resolve, 100 * tentativa));
      }
  };
  const saida: Resultado[] = [];
  const parar = () => {
    const mensagem = "não foi gravado: o banco de dados está ocupado. Importe de novo as linhas que faltaram.";
    return [...saida, ...linhas.slice(saida.length).map((linha) => recusar(linha, { duplicada: false, mensagem }))];
  };
  for (let inicio = 0; inicio < linhas.length; inicio += LOTE) {
    const lote = linhas.slice(inicio, inicio + LOTE);
    try {
      saida.push(...(await transacao(lote)));
      continue;
    } catch (erro) {
      if (interrompe(erro)) return parar();
    }
    for (const linha of lote)
      try {
        saida.push(...(await transacao([linha])));
      } catch (erro) {
        if (interrompe(erro)) return parar();
        const duplicada = codigoDoErro(erro) === "P2002";
        // O texto do banco é técnico e em inglês: fica só no registro do servidor.
        if (!duplicada) console.error("Linha de importação recusada pelo banco", codigoDoErro(erro) || (erro as Error)?.name);
        saida.push(
          recusar(linha, {
            duplicada,
            mensagem: duplicada
              ? "código cadastrado por outra pessoa durante a importação."
              : "não foi gravado: o banco de dados recusou os dados desta linha.",
          }),
        );
      }
  }
  return saida;
}
