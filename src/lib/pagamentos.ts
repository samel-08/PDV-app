/** Total, recebido, falta e troco em centavos inteiros, sem tolerância. */
export type PagamentoCentavos = { formaPagamento: string; valorCentavos: number };

export function calcularPagamentos(totalCentavos: number, pagamentos: PagamentoCentavos[]) {
  const pagoCentavos = pagamentos.reduce((soma, p) => soma + p.valorCentavos, 0);
  const dinheiroCentavos = pagamentos.reduce(
    (soma, p) => soma + (p.formaPagamento === "DINHEIRO" ? p.valorCentavos : 0),
    0,
  );
  const excedenteCentavos = Math.max(0, pagoCentavos - totalCentavos);
  // Só dinheiro gera troco: excedente em Pix ou cartão é recusado.
  const excedenteValido = excedenteCentavos <= dinheiroCentavos;
  return {
    pagoCentavos,
    dinheiroCentavos,
    restanteCentavos: Math.max(0, totalCentavos - pagoCentavos),
    excedenteCentavos,
    suficiente: pagoCentavos >= totalCentavos,
    excedenteValido,
    trocoCentavos: excedenteValido ? excedenteCentavos : 0,
  };
}
