/**
 * Classifica dei Pokémon per mappa, difficoltà e modalità, mostrata nell'app (schermata «Classifica»).
 * Per ogni forma finale di ogni linea evolutiva (leggendari compresi) calcola con il motore la build
 * di fine partita (Laboratorio al massimo, livello raggiunto nella partita come nell'app) per ogni mappa,
 * livello di difficoltà e modalità, e tiene i migliori.
 *   npx tsx scripts/analysis/rankings.ts <analysis-extra.json> [processi] [--tier 0,2] [--map forest] [--out file.json]
 *        [--top2 40] [--passes 1] [--single]
 *   npx tsx scripts/analysis/rankings.ts --merge parte-0.json parte-1.json … [--out file.json]
 * Due fasi (predefinito): un vaglio rapido di ogni Pokémon (profilo «fast» della ricerca, col suo punto fisso del
 * livello), poi la ricerca completa solo per i migliori --top2 (STAGE2_TOP) del vaglio per mappa, livello e
 * modalità, dal livello trovato dal vaglio e con al più --passes ricerche in più; la classifica (TOP) viene da
 * queste. --single: ricerca completa per tutti (molto più lenta).
 * Senza --tier calcola tutti i livelli; con --tier solo quelli elencati (un processo per livello, poi --merge).
 * --map limita le mappe (anche questo si unisce con --merge).
 * Scrive data/rankings.json, o il file di --out. `analysis-extra.json` contiene le linee evolutive (`evo`)
 * estratte dalla cache locale del gioco (data/pokemon.json): servono solo a sapere quali sono le forme finali.
 * La Sopravvivenza (modalità senza fine, sempre a Normale) si calcola solo col livello 0 e vale per tutti:
 * in una parte senza il livello 0 la sua lista resta vuota e --merge la riempie con quella del livello 0.
 */
import { fork } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { LEVEL_PASSES, optimize } from '../../src/engine/optimizer'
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
  level: number; kos?: number; survivedSec?: number; completed?: boolean; runSec?: number
  /** Millisecondi del calcolo. */
  ms?: number
}

/** Quanti Pokémon per mappa, livello e modalità passano dal vaglio rapido alla ricerca completa (due fasi). */
export const STAGE2_TOP = 40
/** Ricerche in più al livello raggiunto nella ricerca completa, che parte dal livello trovato dal vaglio. */
export const STAGE2_PASSES = 1

/** Un calcolo: Pokémon, mappa, livello di difficoltà e modalità; `level` è il livello da cui parte la ricerca. */
interface Job { mon: string; map: string; tier: number; objective: Objective; level: number }

/** Calcoli di un Pokémon: ogni mappa, livello e modalità (la Sopravvivenza solo al livello 0). */
export function jobsOf(mon: string, maps: string[], tiers: number[]): Job[] {
  const out: Job[] = []
  for (const map of maps) {
    for (const tier of tiers) {
      for (const objective of OBJ) {
        // la modalità senza fine del gioco è sempre a difficoltà Normale: Sopravvivenza calcolata una volta (livello 0)
        if (objective === 'survival' && tier !== DEFAULT_TIER) continue
        out.push({ mon, map, tier, objective, level: ENDGAME_LEVEL })
      }
    }
  }
  return out
}

/**
 * Un calcolo col motore. Il livello della build è quello che la partita raggiunge (levelFromRun, come nell'app).
 * Vaglio (`fast`): profilo rapido della ricerca. Ricerca completa: parte dal livello del vaglio, al più `passes`
 * ricerche in più.
 */
function runJob(data: GameData, j: Job, fast: boolean, passes: number): Row {
  const t = performance.now()
  const r = optimize(data, {
    monKey: j.mon, objective: j.objective, level: j.level, fourthSlot: true, labMax: true, map: j.map, levelFromRun: true,
    ...(j.tier ? { difficulty: j.tier } : {}), ...(fast ? { profile: 'fast' as const } : { levelPasses: passes }),
  })
  const sc = r.score
  return {
    mon: j.mon, map: j.map, tier: j.tier, objective: j.objective, score: sc.total, axes: sc.axes,
    unmodeled: new Set(sc.unmodeled.map(u => u.source)).size, level: r.build.level,
    ...(sc.kos !== undefined ? { kos: sc.kos, survivedSec: sc.survivedSec, completed: sc.completed } : {}),
    ...(sc.runSec !== undefined ? { runSec: sc.runSec } : {}),
    ms: Math.round(performance.now() - t),
  }
}

/** Secondi di calcolo per modalità (somma sui processi), per il registro. */
export function secsByMode(rows: Row[]): string {
  return OBJ.map(o => `${o} ${(rows.filter(r => r.objective === o).reduce((a, r) => a + (r.ms ?? 0), 0) / 1000).toFixed(0)} s`).join(', ')
}

/** Migliori `n` del vaglio per mappa, livello e modalità: i calcoli della ricerca completa, dal livello del vaglio. */
export function stage2Jobs(screen: Row[], n: number): Job[] {
  const cells = new Map<string, Row[]>()
  for (const r of screen) {
    const k = `${r.map}#${r.tier}#${r.objective}`
    const l = cells.get(k)
    if (l) l.push(r)
    else cells.set(k, [r])
  }
  const out: Job[] = []
  for (const rows of cells.values()) {
    for (const r of [...rows].sort((a, b) => b.score - a.score || a.mon.localeCompare(b.mon)).slice(0, n)) {
      out.push({ mon: r.mon, map: r.map, tier: r.tier, objective: r.objective, level: r.level })
    }
  }
  // i calcoli più lunghi prima (KO, poi Sopravvivenza, poi Speedrun; a livello più alto, più scelte), così alla
  // fine restano quelli brevi e i processi finiscono insieme
  const cost: Record<Objective, number> = { damage: 0, survival: 1, speed: 2 }
  return out.sort((a, b) => cost[a.objective] - cost[b.objective] || b.level - a.level || a.mon.localeCompare(b.mon) || a.map.localeCompare(b.map) || a.tier - b.tier)
}

/** Messaggi tra il processo principale e i processi di calcolo. */
type Task = { jobs: Job[]; fast: boolean; passes: number }

/**
 * Esegue i compiti su `n` processi: a ogni processo libero va il prossimo compito (i calcoli durano da 1 s a più
 * di un minuto, quindi una divisione fissa lascerebbe processi fermi).
 */
async function pool(n: number, tasks: Task[]): Promise<Row[]> {
  const out: Row[] = []
  let next = 0
  const worker = () => new Promise<void>((resolve, reject) => {
    const child = fork(fileURLToPath(import.meta.url), ['--shard'], { execArgv: process.execArgv })
    const feed = () => {
      if (next >= tasks.length) { child.send('fine'); return }
      child.send(tasks[next++]!)
    }
    child.on('message', m => { out.push(...(m as Row[])); feed() })
    child.on('error', reject)
    child.on('exit', code => (code ? reject(new Error(`processo uscito con ${code}`)) : resolve()))
    feed()
  })
  await Promise.all(Array.from({ length: Math.min(n, tasks.length) }, worker))
  return out
}

/**
 * Argomenti della riga di comando: posizionali, --tier e --map (elenchi con virgole), --out, --merge (file da
 * unire), --top2 (quanti passano alla ricerca completa), --passes, --single (ricerca completa per tutti).
 */
export function parseArgs(argv: string[]): {
  pos: string[]; tiers: number[] | null; maps: string[] | null; out: string; merge: string[] | null; top2: number; passes: number; single: boolean
} {
  const pos: string[] = []
  let tiers: number[] | null = null, maps: string[] | null = null, out = 'data/rankings.json', merge: string[] | null = null
  let top2 = STAGE2_TOP, passes = STAGE2_PASSES, single = false
  const count = (flag: string, v: string | undefined, min: number) => {
    const x = Number(v)
    if (!Number.isInteger(x) || x < min) throw new Error(`${flag}: valore non valido «${v ?? ''}»`)
    return x
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--tier') {
      tiers = (argv[++i] ?? '').split(',').filter(Boolean).map(Number)
      if (!tiers.length || tiers.some(t => !Number.isInteger(t) || t < 0)) throw new Error(`--tier: livelli non validi «${argv[i] ?? ''}»`)
    } else if (a === '--map') {
      maps = (argv[++i] ?? '').split(',').filter(Boolean)
      if (!maps.length) throw new Error('--map: manca la mappa')
    } else if (a === '--out') {
      out = argv[++i] ?? ''
      if (!out) throw new Error('--out: manca il file')
    } else if (a === '--top2') top2 = count(a, argv[++i], TOP)
    else if (a === '--passes') passes = count(a, argv[++i], 0)
    else if (a === '--single') single = true
    else if (a === '--merge') merge = []
    else if (merge) merge.push(a)
    else pos.push(a)
  }
  return { pos, tiers, maps, out, merge, top2, passes, single }
}

/** Classifica (anche parziale, coi soli livelli `tiers`) dalle righe calcolate. */
function rank(data: GameData, rows: Row[], maps: string[], tiers: number[], candidates: number): Rankings {
  const out: Rankings = { dataVersion: data.version, generatedAt: new Date().toISOString(), level: ENDGAME_LEVEL, candidates, maps: {} }
  for (const map of maps) {
    out.maps[map] = {}
    for (const tier of tiers) {
      const byObj: Record<Objective, RankEntry[]> = { survival: [], speed: [], damage: [] }
      for (const objective of OBJ) {
        // Sopravvivenza: la stessa classifica (livello 0) per ogni livello; vuota se il livello 0 non è in questa parte
        const rowTier = objective === 'survival' ? DEFAULT_TIER : tier
        byObj[objective] = rows.filter(r => r.map === map && r.tier === rowTier && r.objective === objective)
          // a pari punteggio, per nome: i processi restituiscono le righe in ordine variabile
          .sort((a, b) => b.score - a.score || a.mon.localeCompare(b.mon)).slice(0, TOP)
          .map(r => ({
            mon: r.mon, level: r.level, score: Number(r.score.toFixed(4)), axes: { dps: Math.round(r.axes.dps), ehp: Math.round(r.axes.ehp), clear: Math.round(r.axes.clear) }, unmodeled: r.unmodeled,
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
  const { pos, tiers: only, maps: onlyMaps, out: outPath, merge, top2, passes, single } = parseArgs(process.argv.slice(2))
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
  const allMaps = (data.maps ?? []).map(m => m.key)
  const noMap = (onlyMaps ?? []).filter(m => !allMaps.includes(m))
  if (noMap.length) throw new Error(`--map: mappe assenti nei dati: ${noMap.join(', ')}`)
  const maps = onlyMaps ? allMaps.filter(m => onlyMaps.includes(m)) : allMaps
  const evo = (JSON.parse(readFileSync(extraPath, 'utf8')) as { evo: Evo[] }).evo
  const mons = finalForms(evo, data)
  const n = Math.max(1, Number(procArg) || 4)
  const t0 = Date.now()
  const secs = (t: number) => ((Date.now() - t) / 1000).toFixed(0)
  let rows: Row[]
  if (single) {
    // una fase: ricerca completa per ogni Pokémon (dal livello di fine partita)
    rows = await pool(n, mons.map(mon => ({ jobs: jobsOf(mon, maps, tiers), fast: false, passes: LEVEL_PASSES })))
  } else {
    // due fasi: vaglio rapido di tutti (un compito per Pokémon: le statistiche in cache valgono per ogni mappa),
    // poi ricerca completa dei migliori top2 per mappa, livello e modalità, dal livello del vaglio
    const screen = await pool(n, mons.map(mon => ({ jobs: jobsOf(mon, maps, tiers), fast: true, passes: 0 })))
    const t1 = Date.now()
    console.log(`vaglio: ${screen.length} calcoli in ${secs(t0)} s (calcolo per modalità: ${secsByMode(screen)})`)
    // righe del vaglio accanto alla classifica (livelli e punteggi rapidi, per controllare la scelta dei top2)
    writeFileSync(outPath.replace(/\.json$/, '') + '.vaglio.json', JSON.stringify(screen) + '\n')
    const jobs = stage2Jobs(screen, top2)
    rows = await pool(n, jobs.map(j => ({ jobs: [j], fast: false, passes })))
    console.log(`ricerca completa: ${jobs.length} calcoli in ${secs(t1)} s (calcolo per modalità: ${secsByMode(rows)})`)
  }
  const out = rank(data, rows, maps, tiers, mons.length)
  writeFileSync(outPath, JSON.stringify(out) + '\n')
  console.log(`${outPath}: ${mons.length} Pokémon × ${maps.length} mappe × ${tiers.length} difficoltà × 3 modalità in ${secs(t0)} s`)
}

if (process.argv.includes('--shard')) {
  // processo di calcolo: un compito alla volta finché il processo principale non manda «fine»
  process.on('message', m => {
    if (m === 'fine') { process.exit(0) }
    const t = m as Task
    const data = gameData()
    process.send!(t.jobs.map(j => runJob(data, j, t.fast, t.passes)))
  })
} else if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(e => { console.error(e); process.exit(1) })
}
