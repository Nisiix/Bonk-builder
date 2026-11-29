/**
 * Codice build del gioco («PBB1.»), da incollare in PokéBonk: Build → Le mie build → Importa codice.
 *
 * Formato (bundle buildshare-*.js della v0.10.42, funzioni di codifica e lettura del codice): `PBB1.` seguito dal
 * JSON della build in base64url (UTF-8, senza `=`). Nessun checksum né firma: il gioco lo legge sul posto.
 * Campi: m = linea (id della specie base), p = [mosse (id), vitamine, fusioni, strumenti, mosse preferite (id),
 * coppie di mosse da unire (id)], n = nota, r = Reliquie, o = Archivio di mosse, a = autore, i = Archivio di
 * strumenti, f = id dell'account dell'autore. Limiti del piano del gioco in GAME_PLAN_LIMITS.
 *
 * Il piano del gioco segna solo cosa prendere: niente livelli delle mosse, ★, dosi delle vitamine o copie.
 */
import type { Build, GameData } from './engine/types'

export const GAME_CODE_PREFIX = 'PBB1.'
/** Limiti del «Piano di build» del gioco (le coppie di mosse da unire contano tra le fusioni). */
export const GAME_PLAN_LIMITS = { moves: 8, vits: 5, fus: 3, relics: 3, note: 300, author: 32 } as const
export const GAME_CODE_AUTHOR = 'Bonk builder'

/** data/game-ids.json: id della linea per ogni Pokémon (chiave) e id di ogni mossa. */
export interface GameIds { version: string; members: Record<string, number>; moves: Record<string, number> }

/** Contenuto del codice, con i nomi dei campi del gioco. */
export interface GameCodePayload {
  m: number
  p: [number[], string[], string[], string[], number[], [number, number][]]
  n?: string
  r?: string[]
  o: string[]
  a: string
  i: string[]
  f: string
}

export type GameCodeResult =
  | { ok: true; code: string; payload: GameCodePayload; dropped: string[] }
  | { ok: false; reason: string }

const toBase64Url = (s: string) => {
  let bin = ''
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const fromBase64Url = (s: string) =>
  new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)))

export const encodeGameCode = (payload: GameCodePayload): string => GAME_CODE_PREFIX + toBase64Url(JSON.stringify(payload))

/** Legge un codice come fa il gioco (prefisso, poi base64url e JSON); null se non è un codice build. */
export function decodeGameCode(code: string): GameCodePayload | null {
  const at = code.indexOf(GAME_CODE_PREFIX)
  if (at < 0) return null
  const body = code.slice(at + GAME_CODE_PREFIX.length).match(/^[A-Za-z0-9_-]+/)?.[0]
  if (!body) return null
  try {
    const v = JSON.parse(fromBase64Url(body)) as GameCodePayload
    return v && Number.isInteger(v.m) && Array.isArray(v.p) ? v : null
  } catch {
    return null
  }
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every(x => b.includes(x))

/**
 * Codice del gioco per una build del Bonk builder. Le Unioni che sono la fusione firma della linea con quelle due
 * mosse vanno tra le fusioni (chiave «fu-…»); le altre come coppia di mosse da unire. Strumenti e vitamine in ordine
 * di copie e livelli. Ciò che supera i limiti del piano del gioco finisce in `dropped` (chiavi come le sorgenti del punteggio).
 */
export function buildGameCode(build: Build, data: Pick<GameData, 'fusions'>, ids: GameIds | null, note = ''): GameCodeResult {
  if (!ids) return { ok: false, reason: 'mancano gli identificativi del gioco (data/game-ids.json): esegui npm run game-ids' }
  const m = ids.members[build.monKey]
  if (m === undefined) return { ok: false, reason: 'questo Pokémon non ha un identificativo del gioco' }
  const dropped: string[] = []

  const unions = build.unions.slice(0, GAME_PLAN_LIMITS.fus)
  dropped.push(...build.unions.slice(GAME_PLAN_LIMITS.fus).map(u => `${u[0]}+${u[1]}`))
  // le mosse delle Unioni prima: le coppie da unire valgono solo se entrambe le mosse sono nel piano
  const moveKeys = [...new Set([...unions.flat(), ...build.moves])]
  const kept = moveKeys.slice(0, GAME_PLAN_LIMITS.moves)
  dropped.push(...moveKeys.slice(GAME_PLAN_LIMITS.moves))
  const missing = kept.filter(k => ids.moves[k] === undefined)
  if (missing.length) return { ok: false, reason: `mosse senza identificativo del gioco: ${missing.join(', ')}` }
  const moves = kept.map(k => ids.moves[k]!)

  const fus: string[] = []
  const links: [number, number][] = []
  for (const [a, b] of unions) {
    const sig = data.fusions.find(f => f.kind === 'signature' && (f.member === undefined || f.member === m) && f.moves && sameSet(f.moves, [a, b]))
    if (sig) { fus.push(sig.key); continue }
    const x = ids.moves[a]!, y = ids.moves[b]!
    links.push(x < y ? [x, y] : [y, x])
  }

  const byCount = (r: Record<string, number>) => Object.entries(r).filter(([, n]) => n > 0).sort((p, q) => q[1] - p[1]).map(([k]) => k)
  const vitsAll = byCount(build.vitamins)
  const vits = vitsAll.slice(0, GAME_PLAN_LIMITS.vits)
  dropped.push(...vitsAll.slice(GAME_PLAN_LIMITS.vits).map(k => `vitamin:${k}`))
  const items = byCount(build.items)
  const relics = build.relics.slice(0, GAME_PLAN_LIMITS.relics)
  dropped.push(...build.relics.slice(GAME_PLAN_LIMITS.relics))

  const n = note.trim().slice(0, GAME_PLAN_LIMITS.note)
  const payload: GameCodePayload = {
    m,
    p: [moves, vits, fus, items, [], links],
    ...(n ? { n } : {}),
    ...(relics.length ? { r: relics } : {}),
    o: [],
    a: GAME_CODE_AUTHOR.slice(0, GAME_PLAN_LIMITS.author),
    i: [],
    f: '',
  }
  return { ok: true, code: encodeGameCode(payload), payload, dropped }
}
