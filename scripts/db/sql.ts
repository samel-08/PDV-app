/**
 * Divide um arquivo SQL em instruções. Respeita textos, identificadores entre
 * aspas, comentários, corpos $$ (PostgreSQL) e o bloco BEGIN ... END dos
 * gatilhos do SQLite, que têm ponto e vírgula por dentro.
 */
export function dividirSql(texto: string): string[] {
  const fonte = texto.replace(/\r\n/g, "\n");
  const instrucoes: string[] = [];
  let atual = "";
  const fechar = () => {
    if (atual.trim()) instrucoes.push(atual.trim());
    atual = "";
  };
  for (let i = 0; i < fonte.length; ) {
    const trecho = fonte.slice(i);
    if (trecho.startsWith("--")) {
      const fim = trecho.indexOf("\n");
      i += fim < 0 ? trecho.length : fim;
      continue;
    }
    const bloco = /^(?:'(?:[^']|'')*'|"(?:[^"]|"")*"|\$\$[\s\S]*?\$\$)/.exec(trecho)?.[0];
    if (bloco) {
      atual += bloco;
      i += bloco.length;
      continue;
    }
    if (fonte[i] === ";") {
      const gatilhoSqlite = /^\s*CREATE\s+TRIGGER\b[\s\S]*\bBEGIN\b/i.test(atual);
      if (!gatilhoSqlite || /\bEND\s*$/i.test(atual)) fechar();
      else atual += ";";
      i++;
      continue;
    }
    atual += fonte[i++];
  }
  fechar();
  return instrucoes;
}
