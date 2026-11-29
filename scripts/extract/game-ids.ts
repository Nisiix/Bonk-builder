/**
 * Identificativi numerici del gioco per il codice build «PBB1.» (nel gioco: Build → Importa codice).
 * Il codice cita la linea del Pokémon con l'id della specie base e le mosse con il loro id: data/game-data.json
 * ha solo le chiavi, quindi qui si prendono gli id da pokemon.json e moves.json in /data/ del gioco.
 *
 * Scrive data/game-ids.json. Non entra nell'impronta del motore né nella classifica.
 *
 * Uso: `npm run game-ids -- [cartella della cache]` (di default la build più recente in .cache/), oppure in automatico
 * alla fine di `npm run extract`.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { GameData } from '../../src/engine/types'
import type { GameIds } from '../../src/gameCode'

type Obj = Record<string, unknown>
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x)

/**
 * Specie a cui la linea non risale (il registro del gioco, `root`): i baby di Johto tranne Togepi. È il Set del
 * bundle assets-*.js (v0.10.42); `detectBabies` lo rilegge dai bundle e questo è solo il ripiego.
 */
export const GAME_BABIES: readonly number[] = [172, 173, 174, 236, 238, 239, 240]

/**
 * Cerca nei bundle il Set dei baby: un `new Set([…])` di soli numeri che contiene Pichu (172) e Tyrogue (236).
 * Se non lo trova, o ne trova più di uno diverso, restituisce null.
 */
export function detectBabies(sources: string[]): number[] | null {
  const found = new Set<string>()
  for (const src of sources) {
    for (const m of src.matchAll(/new Set\(\[(\d+(?:,\d+)*)\]\)/g)) {
      const ids = m[1]!.split(',').map(Number)
      if (ids.includes(172) && ids.includes(236) && ids.length <= 20) found.add(ids.join(','))
    }
  }
  return found.size === 1 ? [...found][0]!.split(',').map(Number) : null
}

/**
 * Id della linea (specie base) per ogni Pokémon di game-data e id di ogni mossa. La linea segue `evoFrom` come
 * `root` del gioco: si risale finché la pre-evoluzione esiste, sta nel Pokédex della stagione (id ≤ maxDex, qui il
 * più alto tra i Pokémon di game-data) e non è un baby.
 */
export function buildGameIds(
  data: Pick<GameData, 'version' | 'mons' | 'moves'>, species: unknown[], dexMoves: unknown[], babies: readonly number[] = GAME_BABIES,
): { ids: GameIds; warnings: string[] } {
  const warnings: string[] = []
  const sp = species.filter(isObj).filter(s => typeof s.id === 'number' && typeof s.key === 'string')
  const byKey = new Map(sp.map(s => [s.key as string, s]))
  const byId = new Map(sp.map(s => [s.id as number, s]))
  const known = data.mons.map(m => byKey.get(m.key)).filter(Boolean) as Obj[]
  const maxDex = Math.max(0, ...known.map(s => s.id as number))
  const baby = new Set(babies)

  const members: Record<string, number> = {}
  const noMon: string[] = []
  for (const m of data.mons) {
    let s = byKey.get(m.key)
    if (!s) { noMon.push(m.key); continue }
    const seen = new Set<number>()
    for (;;) {
      const from: unknown = s.evoFrom
      if (typeof from !== 'number' || seen.has(from) || from > maxDex || baby.has(from) || !byId.has(from)) break
      seen.add(from)
      s = byId.get(from)!
    }
    members[m.key] = s.id as number
  }

  const idOfMove = new Map(dexMoves.filter(isObj).filter(x => typeof x.id === 'number' && typeof x.key === 'string').map(x => [x.key as string, x.id as number]))
  const moves: Record<string, number> = {}
  const noMove: string[] = []
  for (const mv of data.moves) {
    const id = idOfMove.get(mv.key)
    if (id === undefined) noMove.push(mv.key)
    else moves[mv.key] = id
  }

  if (noMon.length) warnings.push(`${noMon.length} Pokémon senza id in pokemon.json: ${noMon.slice(0, 8).join(', ')}`)
  if (noMove.length) warnings.push(`${noMove.length} mosse senza id in moves.json (non esportabili nel codice): ${noMove.slice(0, 8).join(', ')}`)
  return { ids: { version: data.version, members, moves }, warnings }
}

/** Legge pokemon.json, moves.json e i bundle da una cartella della cache e scrive data/game-ids.json. */
export function writeGameIds(root: string, dir: string, data: Pick<GameData, 'version' | 'mons' | 'moves'>, log: (m: string) => void = console.log): GameIds {
  const read = (f: string): unknown[] => {
    const p = join(dir, 'data', f)
    const v = existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) as unknown : []
    return Array.isArray(v) ? v : []
  }
  const assets = join(dir, 'assets')
  const sources = existsSync(assets) ? readdirSync(assets).filter(f => f.endsWith('.js')).map(f => readFileSync(join(assets, f), 'utf8')) : []
  const detected = detectBabies(sources)
  if (!detected) log('Attenzione: elenco dei baby non trovato nei bundle, uso quello della v0.10.42')
  const { ids, warnings } = buildGameIds(data, read('pokemon.json'), read('moves.json'), detected ?? GAME_BABIES)
  for (const w of warnings) log(`Attenzione: ${w}`)
  writeFileSync(join(root, 'data/game-ids.json'), JSON.stringify(ids, null, 2) + '\n')
  log(`Scritto data/game-ids.json: ${Object.keys(ids.members).length} Pokémon, ${Object.keys(ids.moves).length} mosse`)
  return ids
}

/** Cartella della build più recente in .cache/ (quella con data/pokemon.json). */
function latestCacheDir(root: string): string | null {
  const base = join(root, '.cache')
  if (!existsSync(base)) return null
  const dirs = readdirSync(base).filter(d => d.startsWith('build-') && existsSync(join(base, d, 'data', 'pokemon.json')))
    .map(d => join(base, d)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  return dirs[0] ?? null
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.cwd()
  const dir = process.argv[2] ? resolve(process.argv[2]) : latestCacheDir(root)
  if (!dir) {
    console.error('Nessuna cache del gioco trovata: esegui npm run extract, oppure passa la cartella della cache')
    process.exit(1)
  }
  const data = JSON.parse(readFileSync(join(root, 'data/game-data.json'), 'utf8')) as GameData
  writeGameIds(root, dir, data)
}
