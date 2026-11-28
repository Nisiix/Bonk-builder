/**
 * Classifica dei Pokémon per mappa, difficoltà e modalità, mostrata nell'app (schermata «Classifica»).
 * Per ogni forma finale di ogni linea evolutiva (leggendari compresi) calcola con il motore la build
 * di fine partita (Laboratorio al massimo) per ogni mappa, livello di difficoltà e modalità, e tiene i migliori.
 *   npx tsx scripts/analysis/rankings.ts <analysis-extra.json> [processi] [--tier 0,2] [--out file.json]
 *   npx tsx scripts/analysis/rankings.ts --merge parte-0.json parte-1.json … [--out file.json]
 * Senza --tier calcola tutti i livelli; con --tier solo quelli elencati (un processo per livello, poi --merge).
 * Scrive data/rankings.json, o il file di --out. `analysis-extra.json` contiene le linee evolutive (`evo`)
 * estratte dalla cache locale del gioco (data/pokemon.json): servono solo a sapere quali sono le forme finali.
 * La Sopravvivenza (modalità senza fine, sempre a Normale) si calcola solo col livello 0 e vale per tutti:
 * in una parte senza il livello 0 la sua lista resta vuota e --merge la riempie con quella del livello 0.
 */
import { fork } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { optimize } from '../../src/engine/optimizer'
import { DEFAULT_TIER } from '../../src/engine/pressure'
import { ENDGAME_LEVEL } from '../../src/engine/stats'
import type { GameData, Objective } from '../../src/engine/types'
import type { Rankings, RankEntry } from '../../src/rankings'

interface Evo { id: number; key: string; evoFrom: number | null }

const OBJ: Objective[] = ['survival', 'speed', 'damage']
/** Quanti Pokémon tenere per mappa e modalità. */
export const TOP = 25

let cached: GameData | null = null
/** Dati di gioco (letti alla prima richiesta, così l'unione delle parti non li carica). */
const gameData = () => (cached ??= JSON.parse(readFileSync('data/game-data.json', 'utf8')) as GameData)
/** Livelli di difficoltà dei dati (senza tabella: solo il Normale). */
const tiersOf = (d: GameData) => d.difficulties?.length ? d.difficulties.map(t => t.tier) : [DEFAULT_TIER]

/** Forme finali presenti nei dati: specie che non sono la pre-evoluzione di nessun'altra. */
export function finalForms(evo: Evo[], d: GameData): string[] {
  const known = new Set(d.mons.map(m => m.key))
  const ids = new Set(evo.filter(e => known.has(e.key)).map(e => e.id))
  const parents = new Set(evo.filter(e => e.evoFrom !== null && ids.has(e.id) && ids.has(e.evoFrom)).map(e => e.evoFrom))
  return evo.filter(e => known.has(e.key) && !parents.has(e.id)).map(e => e.key)
}

type Row = {
  mon: string; map: string; tier: number; objective: Objective; score: number; axes: RankEntry['axes']; unmodeled: number
  kos?: number; survivedSec?: number; completed?: boolean; runSec?: number
}

function runShard({ mons, tiers }: { mons: string[]; tiers: number[] }): Row[] {
  const data = gameData()
  const rows: Row[] = []
  for (const mon of mons) {
    for (const map of (data.maps ?? []).map(m => m.key)) {
      for (const tier of tiers) {
        for (const objective of OBJ) {
          // la modalità senza fine del gioco è sempre a difficoltà Normale: Sopravvivenza calcolata una volta (livello 0)
          if (objective === 'survival' && tier !== DEFAULT_TIER) continue
          const r = optimize(data, { monKey: mon, objective, level: ENDGAME_LEVEL, fourthSlot: true, labMax: true, map, ...(tier ? { difficulty: tier } : {}) })
          const sc = r.score
          rows.push({
            mon, map, tier, objective, score: sc.total, axes: sc.axes, unmodeled: new Set(sc.unmodeled.map(u => u.source)).size,
            ...(sc.kos !== undefined ? { kos: sc.kos, survivedSec: sc.survivedSec, completed: sc.completed } : {}),
            ...(sc.runSec !== undefined ? { runSec: sc.runSec } : {}),
          })
        }
      }
    }
  }
  return rows
}

/** Argomenti della riga di comando: posizionali, --tier (elenco con virgole), --out, --merge (file da unire). */
export function parseArgs(argv: string[]): { pos: string[]; tiers: number[] | null; out: string; merge: string[] | null } {
  const pos: string[] = []
  let tiers: number[] | null = null, out = 'data/rankings.json', merge: string[] | null = null
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--tier') {
      tiers = (argv[++i] ?? '').split(',').filter(Boolean).map(Number)
      if (!tiers.length || tiers.some(t => !Number.isInteger(t) || t < 0)) throw new Error(`--tier: livelli non validi «${argv[i] ?? ''}»`)
    } else if (a === '--out') {
      out = argv[++i] ?? ''
      if (!out) throw new Error('--out: manca il file')
    } else if (a === '--merge') merge = []
    else if (merge) merge.push(a)
    else pos.push(a)
  }
  return { pos, tiers, out, merge }
}

/** Classifica (anche parziale, coi soli livelli `tiers`) dalle righe calcolate. */
function rank(data: GameData, rows: Row[], tiers: number[], candidates: number): Rankings {
  const out: Rankings = { dataVersion: data.version, generatedAt: new Date().toISOString(), level: ENDGAME_LEVEL, candidates, maps: {} }
  for (const map of (data.maps ?? []).map(m => m.key)) {
    out.maps[map] = {}
    for (const tier of tiers) {
      const byObj: Record<Objective, RankEntry[]> = { survival: [], speed: [], damage: [] }
      for (const objective of OBJ) {
        // Sopravvivenza: la stessa classifica (livello 0) per ogni livello; vuota se il livello 0 non è in questa parte
        const rowTier = objective === 'survival' ? DEFAULT_TIER : tier
        byObj[objective] = rows.filter(r => r.map === map && r.tier === rowTier && r.objective === objective)
          .sort((a, b) => b.score - a.score).slice(0, TOP)
          .map(r => ({
            mon: r.mon, score: Number(r.score.toFixed(4)), axes: { dps: Math.round(r.axes.dps), ehp: Math.round(r.axes.ehp), clear: Math.round(r.axes.clear) }, unmodeled: r.unmodeled,
            ...(r.kos !== undefined ? { kos: Math.round(r.kos), survivedSec: Math.round(r.survivedSec!), completed: r.completed! } : {}),
            ...(r.runSec !== undefined ? { runSec: Math.round(r.runSec * 10) / 10 } : {}),
          }))
      }
      out.maps[map]![String(tier)] = byObj
    }
  }
  return out
}

/**
 * Unisce classifiche parziali (stessi dati, livelli diversi) in una: livelli in ordine, un livello presente in
 * due parti è un errore, e la Sopravvivenza del livello 0 si copia in ogni livello della mappa.
 */
export function mergeRankings(parts: Rankings[]): Rankings {
  if (!parts.length) throw new Error('--merge: nessun file da unire')
  const first = parts[0]!
  for (const p of parts) {
    if (p.dataVersion !== first.dataVersion || p.level !== first.level || p.candidates !== first.candidates) {
      throw new Error(`--merge: parti di calcoli diversi (dati ${p.dataVersion} contro ${first.dataVersion})`)
    }
  }
  const maps: Rankings['maps'] = {}
  for (const p of parts) {
    for (const [map, byTier] of Object.entries(p.maps)) {
      const into = maps[map] ??= {}
      for (const [tier, byObj] of Object.entries(byTier)) {
        if (into[tier]) throw new Error(`--merge: livello ${tier} della mappa ${map} in più parti`)
        into[tier] = byObj
      }
    }
  }
  for (const [map, byTier] of Object.entries(maps)) {
    const sorted = Object.keys(byTier).sort((a, b) => Number(a) - Number(b))
    const survival = byTier[String(DEFAULT_TIER)]?.survival
    maps[map] = Object.fromEntries(sorted.map(t => [t, survival ? { ...byTier[t]!, survival } : byTier[t]!]))
  }
  const generatedAt = parts.map(p => p.generatedAt).sort().at(-1)!
  return { dataVersion: first.dataVersion, generatedAt, level: first.level, candidates: first.candidates, maps }
}

async function main() {
  const { pos, tiers: only, out: outPath, merge } = parseArgs(process.argv.slice(2))
  if (merge) {
    const out = mergeRankings(merge.map(f => JSON.parse(readFileSync(f, 'utf8')) as Rankings))
    const noSurvival = Object.entries(out.maps).filter(([, byTier]) => !byTier[String(DEFAULT_TIER)]).map(([m]) => m)
    if (noSurvival.length) console.warn(`attenzione: manca il livello ${DEFAULT_TIER} (Sopravvivenza) per ${noSurvival.join(', ')}`)
    writeFileSync(outPath, JSON.stringify(out) + '\n')
    console.log(`${outPath}: ${merge.length} parti unite, ${Object.keys(out.maps).length} mappe`)
    return
  }
  const [extraPath, procArg] = pos
  if (!extraPath) throw new Error('manca analysis-extra.json')
  const data = gameData()
  const all = tiersOf(data)
  const unknown = (only ?? []).filter(t => !all.includes(t))
  if (unknown.length) throw new Error(`--tier: livelli assenti nei dati: ${unknown.join(', ')}`)
  const tiers = only ? all.filter(t => only.includes(t)) : all
  const evo = (JSON.parse(readFileSync(extraPath, 'utf8')) as { evo: Evo[] }).evo
  const mons = finalForms(evo, data)
  const n = Math.max(1, Number(procArg) || 4)
  const shards = Array.from({ length: n }, (_, i) => mons.filter((_, j) => j % n === i))
  const t0 = Date.now()
  const parts = await Promise.all(shards.map(s => new Promise<Row[]>((resolve, reject) => {
    const child = fork(fileURLToPath(import.meta.url), ['--shard'], { execArgv: process.execArgv })
    child.on('message', m => resolve(m as Row[]))
    child.on('error', reject)
    child.on('exit', code => { if (code) reject(new Error(`processo uscito con ${code}`)) })
    child.send({ mons: s, tiers })
  })))
  const out = rank(data, parts.flat(), tiers, mons.length)
  writeFileSync(outPath, JSON.stringify(out) + '\n')
  console.log(`${outPath}: ${mons.length} Pokémon × ${Object.keys(out.maps).length} mappe × ${tiers.length} difficoltà × 3 modalità in ${((Date.now() - t0) / 1000).toFixed(0)} s`)
}

if (process.argv.includes('--shard')) {
  process.once('message', job => { process.send!(runShard(job as { mons: string[]; tiers: number[] }), () => process.exit(0)) })
} else if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(e => { console.error(e); process.exit(1) })
}
