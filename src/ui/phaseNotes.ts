/**
 * Note delle fasi divise per tipologia, per la pagina del piano. Il motore (phases.ts, mapchoices.ts, speedplan.ts)
 * le scrive come frasi in italiano in un solo elenco; qui si riconoscono dal testo e si mettono nel gruppo giusto,
 * senza toccare il motore (il suo codice entra nell'impronta della classifica).
 */

/** Un elemento della mappa da usare nella fase: il nome e cosa farci («Ditto» → «Copia Miracolseme»). */
export interface MapNote { name: string; action: string }

export interface PhaseNotes {
  /** Elementi della mappa della zona (Ditto, altari, fossili, gabbie…). */
  map: MapNote[]
  /** Evoluzioni e forma a fine fase. */
  evolution: string[]
  /** Note sulle mosse (mossa da dimenticare da Hypno). */
  moves: string[]
  /** Note sulle Unioni (Macchina di Bill). */
  unions: string[]
  /** Note sugli strumenti (economia, Meowth, Poké Ball che mancano). */
  items: string[]
  /** Il resto (zone dello Speedrun, spiegazione della build finale…). */
  other: string[]
}

const MAP_NOTE = /^(.+?) (?:della zona|in questo tratto): (.+?)\.?$/
const EVOLUTION = /^Evolve in |^Forma a fine fase:|forma prima|evolve in /
const MOVES = /Hypno|^Mossa /
const UNIONS = /^Unione .*Macchina di Bill/
const ITEMS = /Meowth|^Economia:|strumenti, ma /

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const sentence = (s: string) => s.replace(/\.$/, '')

/** Divide le note di una fase (già senza livelli) per tipologia, nell'ordine in cui arrivano. */
export function splitPhaseNotes(notes: readonly string[]): PhaseNotes {
  const out: PhaseNotes = { map: [], evolution: [], moves: [], unions: [], items: [], other: [] }
  for (const n of notes) {
    const m = MAP_NOTE.exec(n)
    if (m && !UNIONS.test(n)) out.map.push({ name: m[1]!, action: capital(m[2]!) })
    else if (UNIONS.test(n)) out.unions.push(sentence(n))
    else if (MOVES.test(n)) out.moves.push(sentence(n))
    else if (ITEMS.test(n)) out.items.push(sentence(n))
    else if (EVOLUTION.test(n)) out.evolution.push(sentence(n))
    else out.other.push(n)
  }
  return out
}

/**
 * Ordine stabile tra le fasi: prima le voci già viste nelle fasi prima (nel loro ordine), poi le nuove.
 * Così la stessa voce resta alla stessa riga da una fase all'altra e si vede subito cosa cambia.
 */
export function stableOrder<T>(keys: readonly T[], seen: T[]): T[] {
  for (const k of keys) if (!seen.includes(k)) seen.push(k)
  return seen.filter(k => keys.includes(k))
}
