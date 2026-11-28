/** Numero con virgola decimale all'italiana, segno esplicito opzionale. */
export function formatIt(n: number, digits = 1, signed = false): string {
  const s = Math.abs(n).toFixed(digits).replace('.', ',')
  const sign = n < 0 ? '−' : signed && n > 0 ? '+' : ''
  return sign + s
}
