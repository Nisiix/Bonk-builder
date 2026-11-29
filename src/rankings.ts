import { z } from 'zod'
import { difficultyOf } from './engine/pressure'
import type { GameData, Objective } from './engine/types'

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
}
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
}

const entry = z.object({
  mon: z.string(), level: z.number().optional(), score: z.number(), axes: z.object({ dps: z.number(), ehp: z.number(), clear: z.number() }), unmodeled: z.number(),
  kos: z.number().optional(), survivedSec: z.number().optional(), completed: z.boolean().optional(), runSec: z.number().optional(),
})
const list = z.array(entry)
const schema = z.object({
  dataVersion: z.string(), generatedAt: z.string(), level: z.number(), candidates: z.number(),
  maps: z.record(z.string(), z.record(z.string(), z.object({ survival: list, speed: list, damage: list }))),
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
  return r.data
}
