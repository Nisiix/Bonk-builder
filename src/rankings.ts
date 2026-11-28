import { z } from 'zod'
import type { GameData, Objective } from './engine/types'

/** Un Pokémon in classifica: punteggio dell'obiettivo con la sua build di fine partita migliore. */
export interface RankEntry { mon: string; score: number; axes: { dps: number; ehp: number; clear: number }; unmodeled: number }
/** Classifica precalcolata da scripts/analysis/rankings.ts (data/rankings.json). */
export interface Rankings {
  dataVersion: string
  generatedAt: string
  level: number
  /** Quante forme finali sono state confrontate */
  candidates: number
  maps: Record<string, Record<Objective, RankEntry[]>>
}

const entry = z.object({
  mon: z.string(), score: z.number(), axes: z.object({ dps: z.number(), ehp: z.number(), clear: z.number() }), unmodeled: z.number(),
})
const list = z.array(entry)
const schema = z.object({
  dataVersion: z.string(), generatedAt: z.string(), level: z.number(), candidates: z.number(),
  maps: z.record(z.string(), z.object({ survival: list, speed: list, damage: list })),
})

/**
 * Classifica valida per questi dati di gioco, altrimenti null: una classifica calcolata su un'altra
 * versione dei dati, o con Pokémon e mappe che non esistono più, non si mostra.
 */
export function parseRankings(raw: unknown, data: GameData): Rankings | null {
  const r = schema.safeParse(raw)
  if (!r.success || r.data.dataVersion !== data.version) return null
  const mons = new Set(data.mons.map(m => m.key))
  const maps = new Set((data.maps ?? []).map(m => m.key))
  for (const [map, byObj] of Object.entries(r.data.maps)) {
    if (!maps.has(map)) return null
    for (const l of Object.values(byObj)) if (l.some(e => !mons.has(e.mon))) return null
  }
  return r.data
}
