/**
 * Classifica dei Pokémon per mappa, difficoltà e modalità, mostrata nell'app (schermata «Classifica»).
 * Per ogni forma finale di ogni linea evolutiva (leggendari compresi) calcola con il motore la build
 * di fine partita (Laboratorio al massimo, livello raggiunto nella partita come nell'app) per ogni mappa,
 * livello di difficoltà e modalità, e tiene i migliori.
 *   npx tsx scripts/analysis/rankings.ts <analysis-extra.json> [processi] [--tier 0,2] [--map forest] [--out file.json]
 *        [--top2 40] [--passes 1] [--single]
 *   npx tsx scripts/analysis/rankings.ts --merge parte-0.json parte-1.json … [--out file.json]
 *   npx tsx scripts/analysis/rankings.ts --fill classifica.json [processi] [--tier 0] [--map forest] [--k 10] --out file.json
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
 * Ogni voce salva la sua build; accanto alla classifica `-meta.json` (data/rankings-meta.json) tiene le impronte dei
 * dati, le voci di riserva (fino a STAGE2_TOP per lista) e i tempi medi: servono a rankings-update.ts.
 * --fill ripara i Pokémon persi dal vaglio: per livello e modalità, i migliori --k (FILL_K) di ogni mappa del file
 * che mancano dalla lista di un'altra mappa passano per la ricerca completa su quella mappa (come la fase 2) e
 * entrano dove si classificano (al più TOP per lista).
 */
import { fork } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { validUnions } from '../../src/engine/objectives'
import { LEVEL_PASSES, optimize } from '../../src/engine/optimizer'
import { DEFAULT_TIER } from '../../src/engine/pressure'
import { ENDGAME_LEVEL } from '../../src/engine/stats'
import type { Build, GameData, Objective } from '../../src/engine/types'
import type { OtherEntry, RankRequest, Rankings, RankEntry } from '../../src/rankings'
import { engineHash, fingerprints } from './fingerprints'
import type { Fingerprints } from './fingerprints'

export interface Evo { id: number; key: string; evoFrom: number | null }

export const OBJ: Objective[] = ['survival', 'speed', 'damage']
/** Quanti Pokémon tenere per mappa e modalità. */
export const TOP = 25

let cached: GameData | null = null
/** Dati di gioco (letti alla prima richiesta, così l'unione delle parti non li carica). */
export const gameData = () => (cached ??= JSON.parse(readFileSync('data/game-data.json', 'utf8')) as GameData)
/** Livelli di difficoltà dei dati (senza tabella: solo il Normale). */
export const tiersOf = (d: GameData) => d.difficulties?.length ? d.difficulties.map(t => t.tier) : [DEFAULT_TIER]

/** Forme finali presenti nei dati: specie che non sono la pre-evoluzione di nessun'altra. */
export function finalForms(evo: Evo[], d: GameData): string[] {
  const known = new Set(d.mons.map(m => m.key))
  const ids = new Set(evo.filter(e => known.has(e.key)).map(e => e.id))
  const parents = new Set(evo.filter(e => e.evoFrom !== null && ids.has(e.id) && ids.has(e.evoFrom)).map(e => e.evoFrom))
  return evo.filter(e => known.has(e.key) && !parents.has(e.id)).map(e => e.key)
}

export type Row = {
  mon: string; map: string; tier: number; objective: Objective; score: number; axes: RankEntry['axes']; unmodeled: number
  level: number; kos?: number; survivedSec?: number; completed?: boolean; runSec?: number
  /** Millisecondi del calcolo. */
  ms?: number
  /** Build trovata, fusioni create, punteggio del vaglio e livello da cui è partita la ricerca. */
  build?: Build; fusions?: string[]; screenScore?: number; start?: number
}

/** Quanti Pokémon per mappa, livello e modalità passano dal vaglio rapido alla ricerca completa (due fasi). */
export const STAGE2_TOP = 40
/** Ricerche in più al livello raggiunto nella ricerca completa, che parte dal livello trovato dal vaglio. */
export const STAGE2_PASSES = 1
/** --fill: quanti dei primi di ogni mappa si provano sulle altre mappe dello stesso livello e modalità. */
export const FILL_K = 10

/** Un calcolo: Pokémon, mappa, livello di difficoltà e modalità; `level` è il livello da cui parte la ricerca. */
export interface Job { mon: string; map: string; tier: number; objective: Objective; level: number; screenScore?: number }

/** Opzioni della richiesta di ogni calcolo (salvate nella classifica). */
export const RANK_REQUEST = (passes: number, top2?: number): RankRequest => ({ fourthSlot: true, labMax: true, levelFromRun: true, passes, ...(top2 ? { top2 } : {}) })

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
export function runJob(data: GameData, j: Job, fast: boolean, passes: number): Row {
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
    build: r.build, fusions: validUnions(r.build, data).map(u => u.fusion.key), start: j.level,
    ...(j.screenScore !== undefined ? { screenScore: j.screenScore } : {}),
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
      out.push({ mon: r.mon, map: r.map, tier: r.tier, objective: r.objective, level: r.level, screenScore: r.score })
    }
  }
  // i calcoli più lunghi prima (KO, poi Sopravvivenza, poi Speedrun; a livello più alto, più scelte), così alla
  // fine restano quelli brevi e i processi finiscono insieme
  const cost: Record<Objective, number> = { damage: 0, survival: 1, speed: 2 }
  return out.sort((a, b) => cost[a.objective] - cost[b.objective] || b.level - a.level || a.mon.localeCompare(b.mon) || a.map.localeCompare(b.map) || a.tier - b.tier)
}

/** Messaggi tra il processo principale e i processi di calcolo. */
export type Task = { jobs: Job[]; fast: boolean; passes: number }

/**
 * Esegue i compiti su `n` processi: a ogni processo libero va il prossimo compito (i calcoli durano da 1 s a più
 * di un minuto, quindi una divisione fissa lascerebbe processi fermi).
 */
export async function pool(n: number, tasks: Task[]): Promise<Row[]> {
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
  fill: string | null; k: number
} {
  const pos: string[] = []
  let tiers: number[] | null = null, maps: string[] | null = null, out = 'data/rankings.json', merge: string[] | null = null
  let top2 = STAGE2_TOP, passes = STAGE2_PASSES, single = false, fill: string | null = null, k = FILL_K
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
    else if (a === '--fill') {
      fill = argv[++i] ?? ''
      if (!fill) throw new Error('--fill: manca la classifica')
    } else if (a === '--k') k = count(a, argv[++i], 1)
    else if (a === '--merge') merge = []
    else if (merge) merge.push(a)
    else pos.push(a)
  }
  return { pos, tiers, maps, out, merge, top2, passes, single, fill, k }
}

/** Voce della classifica da una riga calcolata (numeri arrotondati come nel file). */
/** Cifre decimali dei numeri non interi nelle build salvate (attese di benedizioni e strumenti a caso). */
export const BUILD_DECIMALS = 4
const SPARSE = new Set(['keys', 'gain', 'loss', 'gifts'])
/**
 * Build più compatta per il file: numeri arrotondati a BUILD_DECIMALS cifre; nelle attese per chiave (benedizioni,
 * Porygon, strumenti a caso) si tolgono le voci che arrotondate valgono 0.
 */
export function compactBuild<T>(v: T, key = ''): T {
  if (typeof v === 'number') return (Number.isInteger(v) ? v : Number(v.toFixed(BUILD_DECIMALS))) as T
  if (Array.isArray(v)) return v.map(x => compactBuild(x)) as T
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v)) {
      const c = compactBuild(x, k)
      if (SPARSE.has(key) && c === 0) continue
      out[k] = c
    }
    return out as T
  }
  return v
}

export function toEntry(r: Row): RankEntry {
  return {
    mon: r.mon, level: r.level, score: Number(r.score.toFixed(4)), axes: { dps: Math.round(r.axes.dps), ehp: Math.round(r.axes.ehp), clear: Math.round(r.axes.clear) }, unmodeled: r.unmodeled,
    ...(r.kos !== undefined ? { kos: Math.round(r.kos), survivedSec: Math.round(r.survivedSec!), completed: r.completed! } : {}),
    ...(r.runSec !== undefined ? { runSec: Math.round(r.runSec * 10) / 10 } : {}),
    ...(r.build ? { build: compactBuild(r.build), fusions: r.fusions ?? [] } : {}),
    ...(r.screenScore !== undefined ? { screenScore: Number(r.screenScore.toFixed(4)) } : {}),
    ...(r.start !== undefined ? { start: r.start } : {}),
  }
}

/**
 * Voci oltre le prime TOP della ricerca completa tenute da parte (fino a STAGE2_TOP per lista): con la loro build
 * servono all'aggiornamento incrementale per i Pokémon appena sotto il taglio.
 */
export const RESERVE = STAGE2_TOP - TOP

/**
 * Dati della classifica per l'aggiornamento incrementale (data/rankings-meta.json, accanto alla classifica; non
 * entra nell'app): impronte dei dati usati, voci di riserva, Pokémon confrontati e tempi medi dei calcoli.
 */
export interface RankMeta {
  dataVersion: string
  generatedAt: string
  fingerprints: Fingerprints
  /** Stessa forma di Rankings.maps; la Sopravvivenza solo al livello 0. */
  reserve: Rankings['maps']
  /** Forme finali confrontate. */
  mons: string[]
  /** Secondi di calcolo medi per calcolo e modalità: vaglio rapido e ricerca completa. */
  timing?: { screen: Partial<Record<Objective, number>>; full: Partial<Record<Objective, number>> }
}
/** File dei dati dell'aggiornamento accanto alla classifica. */
export const metaPathOf = (rankingsPath: string) => rankingsPath.replace(/\.json$/, '') + '-meta.json'

/** Secondi medi per calcolo e modalità. */
export function avgSecs(rows: Row[]): Partial<Record<Objective, number>> {
  const out: Partial<Record<Objective, number>> = {}
  for (const o of OBJ) {
    const rs = rows.filter(r => r.objective === o && r.ms !== undefined)
    if (rs.length) out[o] = Number((rs.reduce((a, r) => a + r.ms!, 0) / rs.length / 1000).toFixed(2))
  }
  return out
}

/** Ordine delle liste: punteggio, poi nome (i processi restituiscono le righe in ordine variabile). */
export const byScore = (a: RankEntry, b: RankEntry) => b.score - a.score || a.mon.localeCompare(b.mon)

/**
 * Inserisce voci in una lista (prime TOP) e nella sua riserva: una voce nuova sostituisce quella dello stesso
 * Pokémon, `drop` toglie Pokémon. `entered`: Pokémon entrati nelle prime TOP. Non modifica le liste date.
 */
export function place(top: RankEntry[], reserve: RankEntry[], adds: RankEntry[], drop: ReadonlySet<string> = new Set()): { top: RankEntry[]; reserve: RankEntry[]; entered: string[] } {
  const repl = new Set(adds.map(e => e.mon))
  const all = [...top, ...reserve].filter(e => !repl.has(e.mon) && !drop.has(e.mon)).concat(adds.filter(e => !drop.has(e.mon))).sort(byScore)
  const was = new Set(top.map(e => e.mon))
  const nt = all.slice(0, TOP)
  return { top: nt, reserve: all.slice(TOP, TOP + RESERVE), entered: nt.filter(e => !was.has(e.mon)).map(e => e.mon) }
}

/** La Sopravvivenza del livello 0 in ogni livello di ogni mappa (la modalità senza fine è sempre a Normale). */
export function syncSurvival(maps: Rankings['maps']): void {
  for (const byTier of Object.values(maps)) {
    const survival = byTier[String(DEFAULT_TIER)]?.survival
    if (survival) for (const t of Object.keys(byTier)) byTier[t] = { ...byTier[t]!, survival }
  }
}

/**
 * --fill, calcoli: per livello e modalità (Sopravvivenza solo al livello 0), U = unione dei primi `k` di ogni mappa
 * del file; per ogni mappa di `maps` (tutte senza; `cells`: solo quelle liste) i Pokémon di U che non sono nella sua
 * lista né nella sua riserva. Si parte dal
 * livello della voce migliore del Pokémon (la posizione più alta tra le mappe), come la fase 2 parte dal vaglio.
 */
export function fillJobs(r: Rankings, k: number, tiers: number[] | null = null, maps: string[] | null = null, cells: ReadonlySet<string> | null = null, reserve: Rankings['maps'] = {}): Job[] {
  const all = Object.keys(r.maps)
  const out: Job[] = []
  const tierKeys = [...new Set(all.flatMap(m => Object.keys(r.maps[m]!)))].map(Number).sort((a, b) => a - b)
  for (const tier of tierKeys.filter(t => !tiers || tiers.includes(t))) {
    for (const objective of OBJ) {
      if (objective === 'survival' && tier !== DEFAULT_TIER) continue
      // Pokémon di U con la loro posizione migliore e il livello di quella voce
      const best = new Map<string, { pos: number; level: number }>()
      for (const m of all) {
        (r.maps[m]![String(tier)]?.[objective] ?? []).slice(0, k).forEach((e, pos) => {
          const b = best.get(e.mon)
          if (!b || pos < b.pos) best.set(e.mon, { pos, level: e.level ?? ENDGAME_LEVEL })
        })
      }
      for (const map of all.filter(m => !maps || maps.includes(m))) {
        const list = r.maps[map]![String(tier)]?.[objective]
        if (!list || (cells && !cells.has(cellKey(map, tier, objective)))) continue
        // chi è già nella riserva ha già la sua ricerca completa
        const have = new Set([...list, ...(reserve[map]?.[String(tier)]?.[objective] ?? [])].map(e => e.mon))
        for (const [mon, b] of [...best].sort(([a], [c]) => a.localeCompare(c))) {
          if (!have.has(mon)) out.push({ mon, map, tier, objective, level: b.level })
        }
      }
    }
  }
  return out
}

/**
 * --fill, unione: ogni riga entra nella lista della sua mappa, livello e modalità dove si classifica (a pari
 * punteggio per nome), al più TOP; la Sopravvivenza del livello 0 si copia negli altri livelli della mappa.
 * `changed`: voci nuove per «livello/modalità». Non modifica `r`.
 */
export function fillInsert(r: Rankings, rows: Row[], reserve: Rankings['maps'] = {}): { out: Rankings; reserve: Rankings['maps']; changed: Record<string, number> } {
  const maps: Rankings['maps'] = JSON.parse(JSON.stringify(r.maps))
  const res: Rankings['maps'] = JSON.parse(JSON.stringify(reserve))
  const changed: Record<string, number> = {}
  const cells = new Map<string, Row[]>()
  for (const row of rows) {
    const key = cellKey(row.map, row.tier, row.objective)
    cells.set(key, [...(cells.get(key) ?? []), row])
  }
  for (const add of cells.values()) {
    const { map, tier, objective } = add[0]!
    const byObj = maps[map]?.[String(tier)]
    if (!byObj) continue
    const resObj = ((res[map] ??= {})[String(tier)] ??= { survival: [], speed: [], damage: [] })
    const known = new Set([...byObj[objective], ...resObj[objective]].map(e => e.mon))
    const p = place(byObj[objective], resObj[objective], add.filter(x => !known.has(x.mon)).map(toEntry))
    const key = `${tier}/${objective}`
    changed[key] = (changed[key] ?? 0) + p.entered.length
    byObj[objective] = p.top
    resObj[objective] = p.reserve
  }
  syncSurvival(maps)
  return { out: { ...r, generatedAt: new Date().toISOString(), maps }, reserve: res, changed }
}

/** Chiave di una lista: mappa, livello e modalità. */
export const cellKey = (map: string, tier: number | string, objective: Objective) => `${map}#${tier}#${objective}`

/** Voce senza build degli altri Pokémon (numeri come nel file). */
export function toOther(e: Pick<RankEntry, 'mon' | 'score' | 'axes' | 'unmodeled'>, quick = false): OtherEntry {
  return { mon: e.mon, score: Number(e.score.toFixed(4)), axes: { dps: Math.round(e.axes.dps), ehp: Math.round(e.axes.ehp), clear: Math.round(e.axes.clear) }, unmodeled: e.unmodeled, ...(quick ? { quick } : {}) }
}

/**
 * Classifica (anche parziale, coi soli livelli `tiers`) dalle righe calcolate. Con le righe del vaglio (`screen`)
 * anche gli altri Pokémon di ogni lista: dopo le prime TOP quelli della ricerca completa, poi gli altri del vaglio.
 */
export function rank(data: GameData, rows: Row[], maps: string[], tiers: number[], candidates: number, request?: RankRequest, screen: Row[] = []): { out: Rankings; reserve: Rankings['maps'] } {
  const out: Rankings = { dataVersion: data.version, generatedAt: new Date().toISOString(), level: ENDGAME_LEVEL, candidates, maps: {}, others: {}, ...(request ? { request } : {}) }
  const reserve: Rankings['maps'] = {}
  for (const map of maps) {
    out.maps[map] = {}
    out.others![map] = {}
    reserve[map] = {}
    for (const tier of tiers) {
      const byObj: Record<Objective, RankEntry[]> = { survival: [], speed: [], damage: [] }
      const res: Record<Objective, RankEntry[]> = { survival: [], speed: [], damage: [] }
      const oth: Record<Objective, OtherEntry[]> = { survival: [], speed: [], damage: [] }
      for (const objective of OBJ) {
        // Sopravvivenza: la stessa classifica (livello 0) per ogni livello; vuota se il livello 0 non è in questa parte
        const rowTier = objective === 'survival' ? DEFAULT_TIER : tier
        const all = rows.filter(r => r.map === map && r.tier === rowTier && r.objective === objective).map(toEntry).sort(byScore)
        byObj[objective] = all.slice(0, TOP)
        // riserva: la Sopravvivenza solo al livello 0
        if (objective !== 'survival' || tier === DEFAULT_TIER) res[objective] = all.slice(TOP, TOP + RESERVE)
        const seen = new Set(all.map(e => e.mon))
        const quick = screen.filter(r => r.map === map && r.tier === rowTier && r.objective === objective && !seen.has(r.mon)).map(toEntry).sort(byScore)
        oth[objective] = [...all.slice(TOP).map(e => toOther(e)), ...quick.map(e => toOther(e, true))]
      }
      out.maps[map]![String(tier)] = byObj
      out.others![map]![String(tier)] = oth
      reserve[map]![String(tier)] = res
    }
  }
  return { out, reserve }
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
  // gli altri Pokémon: stesse regole (la Sopravvivenza del livello 0 in ogni livello)
  let others: Rankings['others'] | undefined
  if (parts.some(p => p.others)) {
    others = {}
    for (const p of parts) for (const [map, byTier] of Object.entries(p.others ?? {})) Object.assign(others[map] ??= {}, byTier)
    for (const [map, byTier] of Object.entries(others)) {
      const survival = byTier[String(DEFAULT_TIER)]?.survival
      if (survival) for (const t of Object.keys(byTier)) byTier[t] = { ...byTier[t]!, survival }
      others[map] = byTier
    }
  }
  const generatedAt = parts.map(p => p.generatedAt).sort().at(-1)!
  return { dataVersion: first.dataVersion, generatedAt, level: first.level, candidates: first.candidates, maps, ...(first.request ? { request: first.request } : {}), ...(others ? { others } : {}) }
}

/** Unisce i dati dell'aggiornamento delle parti (stesse impronte): riserve per mappa e livello, tempi medi. */
export function mergeMeta(parts: RankMeta[]): RankMeta {
  const first = parts[0]!
  if (parts.some(p => JSON.stringify(p.fingerprints) !== JSON.stringify(first.fingerprints))) throw new Error('--merge: parti con impronte dei dati diverse')
  const reserve: Rankings['maps'] = {}
  for (const p of parts) for (const [map, byTier] of Object.entries(p.reserve)) Object.assign(reserve[map] ??= {}, byTier)
  const timing = { screen: {}, full: {} } as NonNullable<RankMeta['timing']>
  for (const p of parts) { Object.assign(timing.screen, p.timing?.screen); Object.assign(timing.full, p.timing?.full) }
  return { ...first, generatedAt: parts.map(p => p.generatedAt).sort().at(-1)!, reserve, timing }
}

/** Dati dell'aggiornamento per una classifica appena calcolata coi dati `data`. */
export function metaOf(data: GameData, reserve: Rankings['maps'], mons: string[], timing?: RankMeta['timing']): RankMeta {
  return { dataVersion: data.version, generatedAt: new Date().toISOString(), fingerprints: fingerprints(data, engineHash()), reserve, mons, ...(timing ? { timing } : {}) }
}

/** Scrive classifica e dati dell'aggiornamento. */
export function writeStore(outPath: string, r: Rankings, meta: RankMeta | null): void {
  writeFileSync(outPath, JSON.stringify(r) + '\n')
  if (meta) writeFileSync(metaPathOf(outPath), JSON.stringify(meta) + '\n')
}
const readMeta = (rankingsPath: string): RankMeta | null => {
  try { return JSON.parse(readFileSync(metaPathOf(rankingsPath), 'utf8')) as RankMeta } catch { return null }
}

async function main() {
  const { pos, tiers: only, maps: onlyMaps, out: outPath, merge, top2, passes, single, fill, k } = parseArgs(process.argv.slice(2))
  if (fill) {
    const before = JSON.parse(readFileSync(fill, 'utf8')) as Rankings
    if (before.dataVersion !== gameData().version) throw new Error(`--fill: classifica di dati diversi (${before.dataVersion} contro ${gameData().version})`)
    const jobs = fillJobs(before, k, only, onlyMaps)
    const t0 = Date.now()
    console.log(`riempimento: ${jobs.length} calcoli (primi ${k} di ogni mappa)`)
    const rows = await pool(Math.max(1, Number(pos[0]) || 4), jobs.map(j => ({ jobs: [j], fast: false, passes })))
    const meta = readMeta(fill)
    const { out, reserve, changed } = fillInsert(before, rows, meta?.reserve)
    writeStore(outPath, out, meta && { ...meta, reserve, generatedAt: out.generatedAt })
    for (const [key, n] of Object.entries(changed).sort()) console.log(`${key}: ${n} voci nuove`)
    console.log(`${outPath}: ${jobs.length} calcoli in ${((Date.now() - t0) / 1000).toFixed(0)} s (calcolo per modalità: ${secsByMode(rows)})`)
    return
  }
  if (merge) {
    const out = mergeRankings(merge.map(f => JSON.parse(readFileSync(f, 'utf8')) as Rankings))
    const metas = merge.map(readMeta)
    const noSurvival = Object.entries(out.maps).filter(([, byTier]) => !byTier[String(DEFAULT_TIER)]).map(([m]) => m)
    if (noSurvival.length) console.warn(`attenzione: manca il livello ${DEFAULT_TIER} (Sopravvivenza) per ${noSurvival.join(', ')}`)
    // dati dell'aggiornamento: solo se ogni parte li ha
    const ok = metas.every((m): m is RankMeta => m !== null)
    if (!ok) console.warn('attenzione: qualche parte non ha i dati dell\'aggiornamento (-meta.json): non uniti')
    writeStore(outPath, out, ok ? mergeMeta(metas) : null)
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
  let screenRows: Row[] = []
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
    screenRows = screen
    const jobs = stage2Jobs(screen, top2)
    rows = await pool(n, jobs.map(j => ({ jobs: [j], fast: false, passes })))
    console.log(`ricerca completa: ${jobs.length} calcoli in ${secs(t1)} s (calcolo per modalità: ${secsByMode(rows)})`)
  }
  const { out, reserve } = rank(data, rows, maps, tiers, mons.length, RANK_REQUEST(single ? LEVEL_PASSES : passes, single ? undefined : top2), screenRows)
  writeStore(outPath, out, metaOf(data, reserve, mons, { screen: avgSecs(screenRows), full: avgSecs(rows) }))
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
