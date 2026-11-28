import type { GameData } from './types'

export type SearchKind = 'mon' | 'move' | 'item' | 'relic' | 'passive'
export interface SearchResult { kind: SearchKind; key: string; label: string }

const MISSING_SUFFIX = ' ·ES'

/** Normalizza per il confronto: NFD, senza diacritici, minuscolo, trim. */
export function normalize(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
}

/**
 * Insieme dei valori (italiani) di ogni dizionario, calcolato una volta per oggetto: senza cache
 * ogni traduzione mancante scorrerebbe tutto il dizionario (~14k voci). Il dizionario è trattato
 * come immutabile, come GameData: la cache per identità non si invalida.
 */
const valuesCache = new WeakMap<Record<string, string>, Set<string>>()
function valuesOf(dict: Record<string, string>): Set<string> {
  let v = valuesCache.get(dict)
  if (!v) { v = new Set(Object.values(dict)); valuesCache.set(dict, v) }
  return v
}

export function translate(es: string, dict: Record<string, string>): { text: string; missing: boolean } {
  if (Object.prototype.hasOwnProperty.call(dict, es)) return { text: dict[es], missing: false }
  // Già italiano (valore del dizionario): lasciato invariato.
  if (valuesOf(dict).has(es)) return { text: es, missing: false }
  return { text: `${es}${MISSING_SUFFIX}`, missing: true }
}

interface Entry { kind: SearchKind; key: string; label: string; terms: string[] }

export function searchIndex(data: GameData): (q: string) => SearchResult[] {
  const dict = data.dict ?? {}
  const reverse = new Map<string, string>()
  for (const [es, it] of Object.entries(dict)) if (!reverse.has(it)) reverse.set(it, es)

  const entries: Entry[] = []
  const add = (kind: SearchKind, list: { key: string; name: string }[]) => {
    for (const e of list) {
      const t = translate(e.name, dict)
      const bare = t.missing ? e.name : t.text
      const terms = new Set<string>([normalize(e.name), normalize(bare)])
      const orig = reverse.get(e.name)
      if (orig) terms.add(normalize(orig))
      entries.push({ kind, key: e.key, label: t.text, terms: [...terms] })
    }
  }
  add('mon', data.mons)
  add('move', data.moves)
  add('item', data.items)
  add('relic', data.relics)
  add('passive', data.passives)

  return (q: string) => {
    const n = normalize(q)
    if (!n) return []
    const out: { e: Entry; rank: number }[] = []
    for (const e of entries) {
      let rank = 3
      for (const t of e.terms) {
        if (t === n) rank = Math.min(rank, 0)
        else if (t.startsWith(n)) rank = Math.min(rank, 1)
        else if (t.includes(n)) rank = Math.min(rank, 2)
      }
      if (rank < 3) out.push({ e, rank })
    }
    out.sort((a, b) =>
      a.rank - b.rank ||
      a.e.label.localeCompare(b.e.label, 'it') ||
      a.e.kind.localeCompare(b.e.kind) ||
      a.e.key.localeCompare(b.e.key))
    return out.map(({ e }) => ({ kind: e.kind, key: e.key, label: e.label }))
  }
}
