import { z } from 'zod'
import { buildSchema } from './build-schema'
import { difficultyOf } from './engine/pressure'
import type { Build, GameData, Objective } from './engine/types'

/** Un Pokémon in classifica: punteggio dell'obiettivo con la sua build di fine partita migliore. */
export interface RankEntry {
  mon: string
  /** Livello della build (raggiunto nella partita); assente nelle classifiche precedenti. */
  level?: number
  score: number; axes: { dps: number; ehp: number; clear: number }; unmodeled: number
  /** Simulazione delle ondate (facoltativa: le classifiche precedenti non l'hanno). */
  kos?: number; survivedSec?: number; completed?: boolean
  /** Speedrun: secondi della corsa (farm, tragitti e lotte). */
  runSec?: number
  /**
   * Build della voce (con mappa, difficoltà e Laboratorio): serve all'aggiornamento incrementale
   * (scripts/analysis/rankings-update.ts). Assente nelle classifiche precedenti.
   */
  build?: Build
  /** Fusioni create dalle Unioni della build (chiavi dei dati di gioco), per sapere chi usa una fusione. */
  fusions?: string[]
  /** Punteggio del vaglio rapido (classifica in due fasi) e livello da cui è partita la ricerca completa. */
  screenScore?: number
  start?: number
}
/**
 * Pokémon dopo le prime voci (dal 26º in giù), senza build: quelli della ricerca completa oltre il taglio, poi gli
 * altri in ordine di vaglio rapido (`quick`). «Vedi la build» li calcola al clic.
 */
export interface OtherEntry { mon: string; score: number; axes: { dps: number; ehp: number; clear: number }; unmodeled: number; quick?: boolean }
/** Opzioni della richiesta all'ottimizzatore uguali per tutte le voci (oltre a quelle nella build). */
export interface RankRequest { fourthSlot: boolean; labMax: boolean; levelFromRun: boolean; passes: number; top2?: number }
/** Classifica precalcolata da scripts/analysis/rankings.ts (data/rankings.json). */
export interface Rankings {
  dataVersion: string
  generatedAt: string
  /** Livello da cui parte la ricerca (ogni voce ha poi il suo, `RankEntry.level`). */
  level: number
  /** Quante forme finali sono state confrontate */
  candidates: number
  /** Mappa → livello di difficoltà (`tier` come testo: "0" = Normale) → modalità → classifica. */
  maps: Record<string, Record<string, Record<Objective, RankEntry[]>>>
  /** Opzioni della richiesta (assenti nelle classifiche precedenti). */
  request?: RankRequest
  /** Aggiornamento parziale forzato con un blocco globale cambiato: cosa non è stato ricalcolato. */
  stale?: string[]
  /** Gli altri Pokémon di ogni lista (stessa forma di `maps`), dopo le voci di `maps`. */
  others?: Record<string, Record<string, Partial<Record<Objective, OtherEntry[]>>>>
}

const entry = z.object({
  mon: z.string(), level: z.number().optional(), score: z.number(), axes: z.object({ dps: z.number(), ehp: z.number(), clear: z.number() }), unmodeled: z.number(),
  kos: z.number().optional(), survivedSec: z.number().optional(), completed: z.boolean().optional(), runSec: z.number().optional(),
  build: buildSchema.optional(), fusions: z.array(z.string()).optional(), screenScore: z.number().optional(), start: z.number().optional(),
})
const list = z.array(entry)
const other = z.object({ mon: z.string(), score: z.number(), axes: z.object({ dps: z.number(), ehp: z.number(), clear: z.number() }), unmodeled: z.number(), quick: z.boolean().optional() })
const schema = z.object({
  dataVersion: z.string(), generatedAt: z.string(), level: z.number(), candidates: z.number(),
  maps: z.record(z.string(), z.record(z.string(), z.object({ survival: list, speed: list, damage: list }))),
  request: z.object({ fourthSlot: z.boolean(), labMax: z.boolean(), levelFromRun: z.boolean(), passes: z.number(), top2: z.number().optional() }).optional(),
  stale: z.array(z.string()).optional(),
  others: z.record(z.string(), z.record(z.string(), z.object({ survival: z.array(other).optional(), speed: z.array(other).optional(), damage: z.array(other).optional() }))).optional(),
})

/**
 * Classifica valida per questi dati di gioco, altrimenti null: una classifica calcolata su un'altra
 * versione dei dati, con Pokémon, mappe o livelli di difficoltà che non esistono più, o nella forma
 * precedente (senza i livelli di difficoltà), non si mostra.
 */
export function parseRankings(raw: unknown, data: GameData): Rankings | null {
  const r = schema.safeParse(raw)
  if (!r.success || r.data.dataVersion !== data.version) return null
  const mons = new Set(data.mons.map(m => m.key))
  const maps = new Set((data.maps ?? []).map(m => m.key))
  for (const [map, byTier] of Object.entries(r.data.maps)) {
    if (!maps.has(map)) return null
    for (const [tier, byObj] of Object.entries(byTier)) {
      if (!/^\d+$/.test(tier) || !difficultyOf(data, Number(tier))) return null
      for (const l of Object.values(byObj)) if (l.some(e => !mons.has(e.mon))) return null
    }
  }
  // gli altri Pokémon: si tolgono quelli che i dati non conoscono più (non invalidano la classifica)
  if (r.data.others) for (const byTier of Object.values(r.data.others)) for (const byObj of Object.values(byTier)) {
    for (const k of Object.keys(byObj) as Objective[]) byObj[k] = byObj[k]!.filter(e => mons.has(e.mon))
  }
  return r.data as Rankings
}

/** Stato della classifica per le Impostazioni: anche quella non valida per questi dati (si vede da quali dati viene). */
export interface RankingStatus {
  /** La classifica vale per i dati di gioco della pagina (parseRankings). */
  valid: boolean
  dataVersion: string | null
  generatedAt: string | null
  maps: number
  entries: number
  /** Voci con la build salvata: «Vedi la build» le apre senza ricalcolare. */
  withBuild: number
  /** Parti non ricalcolate di un aggiornamento parziale. */
  stale: string[]
}

export function rankingStatus(raw: unknown, data: GameData): RankingStatus {
  const valid = parseRankings(raw, data)
  const r = (valid ?? (schema.safeParse(raw).success ? raw : null)) as Rankings | null
  const head = (raw && typeof raw === 'object' ? raw : {}) as Partial<Rankings>
  let entries = 0, withBuild = 0
  for (const byTier of Object.values(r?.maps ?? {})) for (const byObj of Object.values(byTier)) for (const l of Object.values(byObj)) {
    entries += l.length
    withBuild += l.filter(e => e.build).length
  }
  return {
    valid: !!valid,
    dataVersion: typeof head.dataVersion === 'string' ? head.dataVersion : null,
    generatedAt: typeof head.generatedAt === 'string' ? head.generatedAt : null,
    maps: Object.keys(r?.maps ?? {}).length, entries, withBuild, stale: r?.stale ?? [],
  }
}
