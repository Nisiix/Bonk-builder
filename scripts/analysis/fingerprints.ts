/**
 * Impronte dei dati di gioco per l'aggiornamento incrementale della classifica (rankings-update.ts): un hash
 * del contenuto per ogni elemento (Pokémon, mossa, fusione, strumento, Reliquia, passiva, vitamina, mappa) e per
 * ogni blocco globale (direttore, difficoltà, lotte, colpi dei boss, modalità senza fine, Prórroga, tabella dei
 * tipi, Laboratorio, archetipi). JSON stabile (chiavi in ordine), SHA-1 abbreviato.
 */
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, posix } from 'node:path'
import type { GameData } from '../../src/engine/types'

/** Tipi di elemento con una chiave. */
export const ELEMENT_KINDS = ['mons', 'moves', 'fusions', 'items', 'relics', 'passives', 'vitamins', 'maps'] as const
export type ElementKind = typeof ELEMENT_KINDS[number]
/** Blocchi globali: se cambiano, cambiano tutte le voci. `engine` è il codice del motore (se passato). */
export const GLOBAL_BLOCKS = ['director', 'difficulties', 'bossFights', 'bossStrikes', 'endless', 'overtime', 'typeChart', 'lab', 'archetypes', 'engine'] as const
export type GlobalBlock = typeof GLOBAL_BLOCKS[number]

export interface Fingerprints {
  dataVersion: string
  elements: Record<ElementKind, Record<string, string>>
  globals: Partial<Record<GlobalBlock, string>>
}

/** JSON con le chiavi degli oggetti in ordine (stesso contenuto → stesso testo). */
export function stableJson(x: unknown): string {
  if (x === undefined) return 'null'
  if (x === null || typeof x !== 'object') return JSON.stringify(x)
  if (Array.isArray(x)) return `[${x.map(stableJson).join(',')}]`
  const o = x as Record<string, unknown>
  return `{${Object.keys(o).filter(k => o[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(',')}}`
}
export const hashOf = (x: unknown): string => createHash('sha1').update(stableJson(x)).digest('hex').slice(0, 16)

/**
 * Impronte dei dati. Il Pokémon comprende i suoi mod di specie (speciesExtras); la mappa comprende i Pokémon che
 * vi compaiono (nemici, boss, guardiani, leggendari), perché la loro vita, il danno e i tipi entrano nella
 * simulazione della mappa. `engine`: hash del codice del motore, se lo si vuole controllare.
 */
export function fingerprints(data: GameData, engine?: string): Fingerprints {
  const extras = new Map<string, unknown[]>()
  for (const x of data.speciesExtras ?? []) extras.set(x.mon, [...(extras.get(x.mon) ?? []), x])
  const byKey = <T extends { key: string }>(xs: T[] | undefined, f: (x: T) => unknown = x => x) =>
    Object.fromEntries((xs ?? []).map(x => [x.key, hashOf(f(x))]))
  const mons = byKey(data.mons, m => ({ m, extras: extras.get(m.key) ?? [] }))
  const maps = byKey(data.maps, m => {
    const refs = new Set([...m.enemies.map(e => e.mon), ...m.bosses, ...m.legendaries, ...(m.guardians ?? []).flat(), ...(m.sanctuary?.legendaries ?? [])])
    return { m, mons: [...refs].sort().map(k => [k, mons[k] ?? null]) }
  })
  const globals: Fingerprints['globals'] = {}
  for (const k of GLOBAL_BLOCKS) {
    if (k === 'engine') { if (engine) globals.engine = engine; continue }
    globals[k] = hashOf(data[k] ?? null)
  }
  return {
    dataVersion: data.version,
    elements: {
      mons, maps, moves: byKey(data.moves), fusions: byKey(data.fusions), items: byKey(data.items), relics: byKey(data.relics),
      passives: byKey(data.passives), vitamins: byKey(data.vitamins),
    },
    globals,
  }
}

export interface ElementDiff { added: string[]; removed: string[]; changed: string[] }
export interface FingerprintDiff {
  elements: Record<ElementKind, ElementDiff>
  /** Blocchi globali cambiati (anche aggiunti o tolti). */
  globals: GlobalBlock[]
  /** Nessuna differenza. */
  same: boolean
}

/** Differenze tra le impronte della classifica (`old`) e quelle dei dati attuali (`cur`). */
export function diffFingerprints(old: Fingerprints, cur: Fingerprints): FingerprintDiff {
  const elements = {} as Record<ElementKind, ElementDiff>
  let same = true
  for (const kind of ELEMENT_KINDS) {
    const a = old.elements[kind] ?? {}, b = cur.elements[kind] ?? {}
    const d: ElementDiff = {
      added: Object.keys(b).filter(k => !(k in a)).sort(),
      removed: Object.keys(a).filter(k => !(k in b)).sort(),
      changed: Object.keys(b).filter(k => k in a && a[k] !== b[k]).sort(),
    }
    if (d.added.length || d.removed.length || d.changed.length) same = false
    elements[kind] = d
  }
  // il codice del motore si confronta solo se è in entrambe
  const globals = GLOBAL_BLOCKS.filter(k => (k !== 'engine' || (old.globals.engine && cur.globals.engine)) && old.globals[k] !== cur.globals[k])
  if (globals.length) same = false
  return { elements, globals, same }
}

/** File del motore che entrano nell'impronta `engine`: il codice della valutazione e le tabelle degli effetti, delle benedizioni e degli elementi della mappa. */
export const ENGINE_FILES = (root: string): string[] => [
  ...readdirSync(join(root, 'src/engine')).filter(f => f.endsWith('.ts') && !f.endsWith('.worker.ts')).sort().map(f => posix.join('src/engine', f)),
  'data/special-effects.ts', 'data/runtime-effects.ts', 'data/blessings.ts', 'data/map-elements.ts',
  'data/ultimate.ts', 'data/director-events.ts', 'data/passive-runtime.ts', 'data/item-roll.ts',
]
/**
 * Hash del codice del motore (cambia con ogni modifica della valutazione: allora serve il ricalcolo completo).
 * Percorsi con «/» e fine riga senza «\r»: lo stesso hash su Windows (core.autocrlf) e su Linux.
 */
export function engineHash(root = '.'): string {
  const h = createHash('sha1')
  for (const f of ENGINE_FILES(root)) h.update(f).update('\0').update(readFileSync(join(root, f), 'utf8').replace(/\r\n/g, '\n'))
  return h.digest('hex').slice(0, 16)
}
