// chart.ts — devolve o atributo `points` de um <polyline>.
// O menor valor fica na base e o maior no topo. Com menos de 2 valores devolve ''.
// `min`/`max` opcionais fixam a escala (para sobrepor dois gráficos na mesma escala).
export function chartPoints(
  values: number[], width = 600, height = 200, pad = 24, minValue?: number, maxValue?: number,
): string {
  if (values.length < 2) return '';
  const min = minValue ?? Math.min(...values);
  const max = maxValue ?? Math.max(...values);
  const span = max - min || 1; // evita divisão por zero quando todos os valores são iguais
  return values
    .map((v, i) => {
      const x = pad + (i / (values.length - 1)) * (width - 2 * pad);
      const y = height - pad - ((v - min) / span) * (height - 2 * pad);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}
