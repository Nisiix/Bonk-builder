import { rawData, isFixtureData } from 'virtual:game-data'
import { gameDataSchema } from './engine/schema'
import type { GameData } from './engine/types'

export { isFixtureData }

export type ParsedGameData = { ok: true; data: GameData } | { ok: false; error: string }

/** Valida i dati con gameDataSchema; in caso di errore riassume i primi problemi in italiano. */
export function parseGameData(raw: unknown): ParsedGameData {
  const r = gameDataSchema.safeParse(raw)
  if (r.success) return { ok: true, data: r.data }
  const issues = r.error.issues.slice(0, 5).map(i => `${i.path.join('.') || '(radice)'}: ${i.message}`)
  const more = r.error.issues.length > 5 ? ` (e altri ${r.error.issues.length - 5} problemi)` : ''
  return { ok: false, error: issues.join('; ') + more }
}

const parsed = parseGameData(rawData)

/** I dati di gioco usati dall'app, già validati; null se non validi (vedi `dataError`). */
export const gameData: GameData | null = parsed.ok ? parsed.data : null
export const dataError: string | null = parsed.ok ? null : parsed.error
