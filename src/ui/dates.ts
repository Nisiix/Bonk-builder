export const STALE_DAYS = 14
const DAY_MS = 86_400_000

/** true se `extractedAt` è più vecchio di `days` giorni rispetto a `now`, o non è una data valida. */
export function isStale(extractedAt: string, now: Date, days = STALE_DAYS): boolean {
  const t = Date.parse(extractedAt)
  if (!Number.isFinite(t)) return true
  return now.getTime() - t > days * DAY_MS
}

/** "GG/MM" in UTC (indipendente dal fuso orario del dispositivo); "??/??" se non è una data. */
export function formatDayMonth(iso: string): string {
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return '??/??'
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}`
}
