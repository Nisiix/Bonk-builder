/**
 * Classifica dei Pokémon per mappa, difficoltà e modalità, mostrata nell'app (schermata «Classifica»).
 * Per ogni forma finale di ogni linea evolutiva (leggendari compresi) calcola con il motore la build
 * di fine partita (Laboratorio al massimo) per ogni mappa, livello di difficoltà e modalità, e tiene i migliori.
 *   npx tsx scripts/analysis/rankings.ts <analysis-extra.json> [processi]
 * Scrive data/rankings.json. `analysis-extra.json` contiene le linee evolutive (`evo`) estratte dalla
 * cache locale del gioco (data/pokemon.json): servono solo a sapere quali sono le forme finali.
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

const data = JSON.parse(readFileSync('data/game-data.json', 'utf8')) as GameData
/** Livelli di difficoltà dei dati (senza tabella: solo il Normale). */
const TIERS = data.difficulties?.length ? data.difficulties.map(t => t.tier) : [DEFAULT_TIER]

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

function runShard(mons: string[]): Row[] {
  const rows: Row[] = []
  for (const mon of mons) {
    for (const map of (data.maps ?? []).map(m => m.key)) {
      for (const tier of TIERS) {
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

async function main() {
  const [extraPath, procArg] = process.argv.slice(2)
  const evo = (JSON.parse(readFileSync(extraPath!, 'utf8')) as { evo: Evo[] }).evo
  const mons = finalForms(evo, data)
  const n = Math.max(1, Number(procArg) || 4)
  const shards = Array.from({ length: n }, (_, i) => mons.filter((_, j) => j % n === i))
  const t0 = Date.now()
  const parts = await Promise.all(shards.map(s => new Promise<Row[]>((resolve, reject) => {
    const child = fork(fileURLToPath(import.meta.url), ['--shard'], { execArgv: process.execArgv })
    child.on('message', m => resolve(m as Row[]))
    child.on('error', reject)
    child.on('exit', code => { if (code) reject(new Error(`processo uscito con ${code}`)) })
    child.send(s)
  })))
  const rows = parts.flat()
  const out: Rankings = { dataVersion: data.version, generatedAt: new Date().toISOString(), level: ENDGAME_LEVEL, candidates: mons.length, maps: {} }
  for (const map of (data.maps ?? []).map(m => m.key)) {
    out.maps[map] = {}
    for (const tier of TIERS) {
      const byObj: Record<Objective, RankEntry[]> = { survival: [], speed: [], damage: [] }
      for (const objective of OBJ) {
        // Sopravvivenza: la stessa classifica (livello 0) per ogni livello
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
  writeFileSync('data/rankings.json', JSON.stringify(out) + '\n')
  console.log(`data/rankings.json: ${mons.length} Pokémon × ${Object.keys(out.maps).length} mappe × ${TIERS.length} difficoltà × 3 modalità in ${((Date.now() - t0) / 1000).toFixed(0)} s`)
}

if (process.argv.includes('--shard')) {
  process.once('message', mons => { process.send!(runShard(mons as string[]), () => process.exit(0)) })
} else if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(e => { console.error(e); process.exit(1) })
}
