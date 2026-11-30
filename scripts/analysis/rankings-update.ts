/**
 * Aggiornamento incrementale della classifica (data/rankings.json) quando cambiano i dati di gioco.
 *   npx tsx scripts/analysis/rankings-update.ts <analysis-extra.json> [processi] [--dry-run] [--force-partial]
 *        [--k 10] [--margin 0.05] [--backfill-builds] [--rankings data/rankings.json]
 * Confronta data/game-data.json con le impronte salvate (data/rankings-meta.json, vedi fingerprints.ts) e
 * ricalcola solo quel che serve:
 * - Pokémon nuovo (forma finale) o cambiato: ricerca completa di quel Pokémon su ogni mappa, livello e modalità;
 *   entra dove si classifica. Pokémon tolto (o non più forma finale): esce dalle liste.
 * - Mappa nuova o cambiata (anche un Pokémon che vi compare): due fasi più riempimento, solo su quella mappa.
 * - Strumento o Reliquia nuovi o cambiati, mossa cambiata: per ogni build salvata (prime TOP e riserva) si
 *   valuta (solo punteggio, senza ricerca) la build con l'elemento al posto di ogni elemento compatibile, o in
 *   più se c'è posto; dove il punteggio sale si rifà la ricerca completa di quella voce (vedi swapNeeds).
 * - Elemento cambiato o tolto (mossa, fusione, strumento, Reliquia, passiva, vitamina): si rifanno le voci la cui
 *   build lo usa; poi il riempimento (come --fill) per le liste toccate.
 * - Blocco globale cambiato (direttore, difficoltà, lotte, colpi dei boss, senza fine, Prórroga, tipi,
 *   Laboratorio, archetipi, codice del motore), vitamina nuova o fusione nuova che non è una firma: serve il
 *   ricalcolo completo (stima del tempo) e ci si ferma; con --force-partial si procede e la classifica è
 *   segnata come in parte non aggiornata (`stale`).
 * --backfill-builds: rifà la ricerca completa di ogni voce senza build (dal suo livello, nessuna ricerca in più)
 *   e salva build e impronte: serve una volta per le classifiche calcolate prima delle build salvate.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { evaluate } from '../../src/engine/objectives'
import { LEVEL_PASSES, MAX_ITEM_COPIES, MAX_RELICS } from '../../src/engine/optimizer'
import { DEFAULT_TIER } from '../../src/engine/pressure'
import { ENDGAME_LEVEL } from '../../src/engine/stats'
import type { Build, GameData, Objective } from '../../src/engine/types'
import type { RankEntry, Rankings } from '../../src/rankings'
import { diffFingerprints, engineHash, fingerprints } from './fingerprints'
import type { FingerprintDiff } from './fingerprints'
import {
  FILL_K, OBJ, STAGE2_PASSES, STAGE2_TOP, TOP, cellKey, fillInsert, fillJobs, finalForms, gameData, jobsOf,
  metaOf, metaPathOf, place, pool, rank, stage2Jobs, syncSurvival, toEntry, writeStore,
} from './rankings'
import type { Evo, Job, RankMeta, Row, Task } from './rankings'

/**
 * Margine del controllo degli scambi per le voci appena sotto il taglio (in unità di punteggio, cioè di logaritmo:
 * 0,05 ≈ 5%). Una voce della riserva si ricalcola se il suo punteggio salvato + il guadagno dello scambio arriva
 * almeno a (ultimo delle prime TOP − margine): la ricerca completa può trovare più del semplice scambio
 * (ribilanciando gli altri posti), quindi si controlla anche chi resta di poco sotto.
 */
export const SWAP_MARGIN = 0.05
/**
 * Guadagno minimo di uno scambio perché una voce delle prime TOP si ricalcoli: 0,001 (0,1%). Sotto ci sono solo
 * effetti di contorno (per esempio il margine dei PS dello Speedrun), che non cambiano l'ordine della lista.
 */
export const SWAP_EPS = 1e-3

/** Secondi medi per calcolo (Round 10, forest, livello 0) se la classifica non ha i suoi tempi. */
export const DEFAULT_TIMING: NonNullable<RankMeta['timing']> = {
  screen: { survival: 1.45, speed: 1.28, damage: 3.83 },
  full: { survival: 13.6, speed: 8.1, damage: 57.7 },
}

/** Un calcolo pianificato, col motivo. */
export interface Planned { job: Job; why: string; fast?: boolean; passes: number }

/** Cosa dicono le differenze dei dati. */
export interface Classified {
  /** Motivi del ricalcolo completo (blocchi globali, vitamina nuova, fusione nuova non firma). */
  full: string[]
  newMons: string[]; changedMons: string[]; droppedMons: string[]
  redoMaps: string[]; removedMaps: string[]
  /** Elementi da controllare con lo scambio (nuovi o cambiati): strumenti, Reliquie, mosse. */
  swap: { items: string[]; relics: string[]; moves: string[] }
  /** Elementi cambiati o tolti: si rifanno le voci che li usano. */
  used: { moves: string[]; fusions: string[]; items: string[]; relics: string[]; passives: string[]; vitamins: string[] }
}

const uniq = (xs: string[]) => [...new Set(xs)].sort()

/**
 * Classifica le differenze. `finals`: forme finali nei dati attuali; `ranked`: Pokémon nelle liste (o confrontati).
 * Una fusione firma nuova rifà i Pokémon che imparano entrambe le mosse; le altre fusioni nuove valgono per molti
 * Pokémon (tipi), quindi chiedono il ricalcolo completo, come le vitamine nuove.
 */
export function classify(diff: FingerprintDiff, data: GameData, finals: string[], compared: string[], ranked: string[]): Classified {
  const e = diff.elements
  const full = diff.globals.map(g => `blocco globale cambiato: ${g}`)
  const sigMons: string[] = []
  for (const k of e.fusions.added) {
    const f = data.fusions.find(x => x.key === k)
    if (f?.kind === 'signature' && f.moves) sigMons.push(...data.mons.filter(m => f.moves!.every(mv => m.learnable.includes(mv))).map(m => m.key))
    else full.push(`fusione nuova non firma: ${k}`)
  }
  for (const k of e.vitamins.added) full.push(`vitamina nuova: ${k}`)
  const finalSet = new Set(finals)
  const droppedMons = uniq([...e.mons.removed, ...ranked.filter(m => !finalSet.has(m))])
  const dropped = new Set(droppedMons)
  const comparedSet = new Set(compared)
  const newMons = uniq(finals.filter(m => !comparedSet.has(m)))
  const changedMons = uniq([...e.mons.changed, ...sigMons].filter(m => finalSet.has(m) && comparedSet.has(m) && !dropped.has(m)))
  const known = new Set((data.maps ?? []).map(m => m.key))
  return {
    full, newMons, changedMons, droppedMons,
    redoMaps: uniq([...e.maps.added, ...e.maps.changed].filter(m => known.has(m))),
    removedMaps: e.maps.removed,
    swap: { items: uniq([...e.items.added, ...e.items.changed]), relics: uniq([...e.relics.added, ...e.relics.changed]), moves: e.moves.changed },
    used: {
      moves: uniq([...e.moves.changed, ...e.moves.removed]), fusions: uniq([...e.fusions.changed, ...e.fusions.removed]),
      items: uniq([...e.items.changed, ...e.items.removed]), relics: uniq([...e.relics.changed, ...e.relics.removed]),
      passives: uniq([...e.passives.changed, ...e.passives.removed]), vitamins: uniq([...e.vitamins.changed, ...e.vitamins.removed]),
    },
  }
}

/** Quali elementi cambiati o tolti usa la voce (con la sua build). */
export function usesOf(entry: RankEntry, c: Classified, data: GameData): string[] {
  const b = entry.build
  if (!b) return []
  const out: string[] = []
  const u = c.used
  for (const k of u.moves) if (b.moves.includes(k)) out.push(`mossa ${k}`)
  for (const k of u.items) if ((b.items[k] ?? 0) > 0) out.push(`strumento ${k}`)
  for (const k of u.relics) if (b.relics.includes(k)) out.push(`Reliquia ${k}`)
  for (const k of u.vitamins) if ((b.vitamins[k] ?? 0) > 0) out.push(`vitamina ${k}`)
  const passive = data.mons.find(m => m.key === entry.mon)?.passive
  for (const k of u.passives) if (passive === k) out.push(`passiva ${k}`)
  for (const k of u.fusions) if (entry.fusions?.includes(k)) out.push(`fusione ${k}`)
  return out
}

/** Varianti della build con l'elemento `key` al posto di uno compatibile o in più (posto libero). */
export function swapVariants(b: Build, kind: 'items' | 'relics' | 'moves', key: string, data: GameData): Build[] {
  const out: Build[] = []
  if (kind === 'items') {
    const it = data.items.find(i => i.key === key)
    if (!it) return out
    const cur = b.items[key] ?? 0
    if (cur >= it.max) return out
    const total = Object.values(b.items).reduce((a, n) => a + n, 0)
    if (total < MAX_ITEM_COPIES) out.push({ ...b, items: { ...b.items, [key]: cur + 1 } })
    for (const [k, n] of Object.entries(b.items)) {
      if (k === key || n <= 0) continue
      // una copia, oppure tutte le copie (fino al massimo dell'elemento)
      for (const m of new Set([1, Math.min(n, it.max - cur)])) {
        const items = { ...b.items, [k]: n - m, [key]: cur + m }
        if (items[k] === 0) delete items[k]
        out.push({ ...b, items })
      }
    }
  } else if (kind === 'relics') {
    if (!data.relics.some(r => r.key === key) || b.relics.includes(key)) return out
    if (b.relics.length < MAX_RELICS) out.push({ ...b, relics: [...b.relics, key] })
    for (let i = 0; i < b.relics.length; i++) out.push({ ...b, relics: b.relics.map((r, j) => (j === i ? key : r)) })
  } else {
    // mossa: solo al posto di una mossa fuori dalle Unioni (aggiungerne una costerebbe scelte di livello)
    const mon = data.mons.find(m => m.key === b.monKey)
    if (!mon?.learnable.includes(key) || b.moves.includes(key)) return out
    const inUnion = new Set(b.unions.flat())
    for (const old of b.moves.filter(m => !inUnion.has(m))) {
      const moveLevels = { ...b.moveLevels }
      if (old in moveLevels) { moveLevels[key] = moveLevels[old]!; delete moveLevels[old] }
      out.push({ ...b, moves: b.moves.map(m => (m === old ? key : m)), ...(b.moveLevels ? { moveLevels } : {}) })
    }
  }
  return out
}

/**
 * Guadagno migliore (punteggio di evaluate coi dati attuali, variante − build salvata) degli scambi con gli
 * elementi `swap`; 0 se nessuno migliora. Solo valutazioni, nessuna ricerca.
 */
export function swapGain(b: Build, objective: Objective, swap: Classified['swap'], data: GameData): { gain: number; with: string | null } {
  const base = evaluate(b, data, objective).total
  let best = { gain: 0, with: null as string | null }
  for (const kind of ['items', 'relics', 'moves'] as const) {
    for (const key of swap[kind]) {
      for (const v of swapVariants(b, kind, key, data)) {
        const g = evaluate(v, data, objective).total - base
        if (g > best.gain) best = { gain: g, with: key }
      }
    }
  }
  return best
}

/** Ingresso dell'aggiornamento: dati attuali, classifica e suoi dati, forme finali, chi esegue i calcoli. */
export interface UpdateInput {
  data: GameData
  rankings: Rankings
  meta: RankMeta
  finals: string[]
  /** Esegue i calcoli (processi in parallelo nello script; nei test una funzione). */
  run: (tasks: Task[]) => Promise<Row[]>
  /** Hash del codice del motore attuale (se le impronte salvate lo hanno). */
  engine?: string
  procs?: number; k?: number; margin?: number; forcePartial?: boolean; dryRun?: boolean
  log?: (line: string) => void
}
export interface UpdateResult {
  status: 'unchanged' | 'full-required' | 'updated' | 'dry-run' | 'needs-backfill'
  classified: Classified
  /** Secondi stimati del ricalcolo completo coi processi dati. */
  estimateSec?: number
  /** Calcoli della ricerca completa pianificati (non il vaglio delle mappe né il riempimento). */
  planned: Planned[]
  rankings: Rankings
  meta: RankMeta
  summary: string[]
}

/** Stima del ricalcolo completo in due fasi (secondi, con `procs` processi). */
export function fullEstimate(maps: number, tiers: number, mons: number, procs: number, timing: RankMeta['timing'] = DEFAULT_TIMING, top2 = STAGE2_TOP): number {
  const t = (k: 'screen' | 'full', o: Objective) => timing?.[k][o] ?? DEFAULT_TIMING[k][o]!
  const lists = (o: Objective) => maps * (o === 'survival' ? 1 : tiers)
  let cpu = 0
  for (const o of OBJ) cpu += lists(o) * (mons * t('screen', o) + Math.min(top2, mons) * t('full', o))
  return cpu / Math.max(1, procs)
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T
const tiersIn = (r: Rankings) => [...new Set(Object.values(r.maps).flatMap(t => Object.keys(t)))].map(Number).sort((a, b) => a - b)

/** Aggiornamento incrementale (vedi in cima al file). Non scrive file: lo fa lo script. */
export async function updateRankings(input: UpdateInput): Promise<UpdateResult> {
  const { data, finals, run } = input
  const log = input.log ?? (() => {})
  const procs = Math.max(1, input.procs ?? 4), k = input.k ?? FILL_K, margin = input.margin ?? SWAP_MARGIN
  const rankings = clone(input.rankings), meta = clone(input.meta)
  const cur = fingerprints(data, input.engine)
  const diff = diffFingerprints(meta.fingerprints, cur)
  const ranked = uniq(Object.values(rankings.maps).flatMap(t => Object.values(t).flatMap(o => Object.values(o).flatMap(l => l.map(e => e.mon)))))
  const c = classify(diff, data, finals, meta.mons, ranked)
  const summary: string[] = []
  const planned: Planned[] = []
  const tiers = tiersIn(rankings)
  const result = (status: UpdateResult['status'], extra: Partial<UpdateResult> = {}): UpdateResult =>
    ({ status, classified: c, planned, rankings, meta, summary, ...extra })

  if (diff.same && meta.dataVersion === data.version && !c.newMons.length && !c.droppedMons.length) {
    summary.push('dati invariati: niente da ricalcolare')
    return result('unchanged')
  }
  if (c.full.length) {
    const est = fullEstimate((data.maps ?? []).length, tiers.length, finals.length, procs, meta.timing, rankings.request?.top2)
    summary.push(...c.full, `serve il ricalcolo completo: circa ${(est / 60).toFixed(0)} min con ${procs} processi (npx tsx scripts/analysis/rankings.ts)`)
    if (!input.forcePartial) return result('full-required', { estimateSec: est })
    rankings.stale = uniq([...(rankings.stale ?? []), ...c.full])
    summary.push('--force-partial: si procede, classifica segnata come in parte non aggiornata')
  }

  // ── Liste: mappe tolte, Pokémon tolti ──
  for (const m of c.removedMaps) { delete rankings.maps[m]; delete meta.reserve[m] }
  const dropped = new Set(c.droppedMons)
  const touched = new Set<string>()
  const cells = (fn: (map: string, tier: string, o: Objective, top: RankEntry[], res: RankEntry[]) => void) => {
    for (const [map, byTier] of Object.entries(rankings.maps)) {
      for (const [tier, byObj] of Object.entries(byTier)) {
        for (const o of OBJ) {
          // Sopravvivenza: una sola lista vera (livello 0), le altre sono copie
          if (o === 'survival' && Number(tier) !== DEFAULT_TIER) continue
          const res = (((meta.reserve[map] ??= {})[tier] ??= { survival: [], speed: [], damage: [] })[o] ??= [])
          fn(map, tier, o, byObj[o], res)
        }
      }
    }
  }
  if (dropped.size) {
    cells((map, tier, o, top, res) => {
      if (![...top, ...res].some(e => dropped.has(e.mon))) return
      const p = place(top, res, [], dropped)
      rankings.maps[map]![tier]![o] = p.top; meta.reserve[map]![tier]![o] = p.reserve
      touched.add(cellKey(map, tier, o))
    })
  }

  // ── Calcoli della ricerca completa ──
  const redoMaps = new Set(c.redoMaps)
  const redoMons = new Set([...c.newMons, ...c.changedMons])
  const otherMaps = Object.keys(rankings.maps).filter(m => !redoMaps.has(m))
  for (const mon of redoMons) {
    for (const job of jobsOf(mon, otherMaps, tiers)) planned.push({ job, why: c.newMons.includes(mon) ? 'Pokémon nuovo' : 'Pokémon cambiato', passes: LEVEL_PASSES })
  }
  const needsBuild = Object.values(c.used).some(l => l.length) || Object.values(c.swap).some(l => l.length)
  let noBuild = 0
  const scheduled = new Set<string>()
  const swapChecked = { entries: 0, evals: 0 }
  cells((map, tier, o, top, res) => {
    if (redoMaps.has(map)) return
    const cut = top.length >= TOP ? top[TOP - 1]!.score : -Infinity
    for (const [i, e] of [...top, ...res].entries()) {
      if (redoMons.has(e.mon) || dropped.has(e.mon)) continue
      if (!e.build) { if (needsBuild) noBuild++; continue }
      const job: Job = { mon: e.mon, map, tier: Number(tier), objective: o, level: e.level ?? ENDGAME_LEVEL }
      const id = `${cellKey(map, tier, o)}#${e.mon}`
      const uses = usesOf(e, c, data)
      if (uses.length) { planned.push({ job, why: `usa ${uses.join(', ')}`, passes: STAGE2_PASSES }); scheduled.add(id); continue }
      if (!Object.values(c.swap).some(l => l.length)) continue
      swapChecked.entries++
      const g = swapGain(e.build, o, c.swap, data)
      // prime TOP: se lo scambio migliora; riserva: se arriva vicino al taglio (SWAP_MARGIN)
      const inTop = i < top.length
      if (g.with && (inTop ? g.gain > SWAP_EPS : e.score + g.gain >= cut - margin)) {
        planned.push({ job, why: `scambio con ${g.with}: +${g.gain.toFixed(3)}`, passes: STAGE2_PASSES }); scheduled.add(id)
      }
    }
  })
  if (noBuild) {
    summary.push(`${noBuild} voci senza build: non si sa cosa usano (prima --backfill-builds)`)
    if (!input.forcePartial) return result('needs-backfill')
    rankings.stale = uniq([...(rankings.stale ?? []), `${noBuild} voci senza build non controllate`])
  }
  summary.push(
    `Pokémon nuovi: ${c.newMons.join(', ') || '—'}; cambiati: ${c.changedMons.join(', ') || '—'}; tolti: ${c.droppedMons.join(', ') || '—'}`,
    `mappe da rifare: ${c.redoMaps.join(', ') || '—'}; tolte: ${c.removedMaps.join(', ') || '—'}`,
    `scambi controllati: ${swapChecked.entries} voci (${[...c.swap.items, ...c.swap.relics, ...c.swap.moves].join(', ') || '—'})`,
    `ricerche complete pianificate: ${planned.length} (${Object.entries(countBy(planned.map(p => p.why.split(':')[0]!))).map(([w, n]) => `${w} ${n}`).join(', ') || '—'})`,
  )
  if (input.dryRun) return result('dry-run')

  const t0 = Date.now()
  // mappe da rifare: due fasi su tutte le forme finali, poi le liste nuove
  if (redoMaps.size) {
    const maps = [...redoMaps]
    const screen = await run(finals.map(mon => ({ jobs: jobsOf(mon, maps, tiers), fast: true, passes: 0 })))
    const s2 = stage2Jobs(screen, rankings.request?.top2 ?? STAGE2_TOP)
    const rows = await run(s2.map(job => ({ jobs: [job], fast: false, passes: rankings.request?.passes ?? STAGE2_PASSES })))
    const { out, reserve } = rank(data, rows, maps, tiers, finals.length, undefined, screen)
    for (const m of maps) {
      rankings.maps[m] = out.maps[m]!; meta.reserve[m] = reserve[m]!
      // gli altri Pokémon delle mappe rifatte; nelle altre restano quelli dell'ultimo giro completo
      rankings.others = { ...(rankings.others ?? {}), [m]: out.others![m]! }
      for (const t of tiers) for (const o of OBJ) touched.add(cellKey(m, t, o))
    }
    log(`mappe ${maps.join(', ')}: ${screen.length} calcoli del vaglio, ${rows.length} della ricerca completa`)
  }
  // ricerche complete: in una volta, poi ogni riga nella sua lista (sostituisce la voce dello stesso Pokémon)
  const rows = await run(planned.map(p => ({ jobs: [p.job], fast: false, passes: p.passes })))
  const byCell = new Map<string, Row[]>()
  for (const r of rows) byCell.set(cellKey(r.map, r.tier, r.objective), [...(byCell.get(cellKey(r.map, r.tier, r.objective)) ?? []), r])
  let entered = 0
  cells((map, tier, o, top, res) => {
    const add = byCell.get(cellKey(map, tier, o))
    if (!add) return
    const p = place(top, res, add.map(toEntry))
    entered += p.entered.length
    rankings.maps[map]![tier]![o] = p.top; meta.reserve[map]![tier]![o] = p.reserve
    touched.add(cellKey(map, tier, o))
  })
  // riempimento delle liste toccate: i primi k delle altre mappe che mancano (chi è sceso può essere sostituito)
  const fj = fillJobs(rankings, k, null, null, touched, meta.reserve)
  const fillRows = await run(fj.map(job => ({ jobs: [job], fast: false, passes: rankings.request?.passes ?? STAGE2_PASSES })))
  const filled = fillInsert(rankings, fillRows, meta.reserve)
  syncSurvival(filled.out.maps)
  const out: Rankings = { ...filled.out, dataVersion: data.version, candidates: finals.length, ...(rankings.stale ? { stale: rankings.stale } : {}) }
  const newMeta: RankMeta = { ...meta, dataVersion: data.version, generatedAt: out.generatedAt, fingerprints: cur, reserve: filled.reserve, mons: finals }
  summary.push(
    `ricalcolate ${rows.length} voci (${entered} nuove nelle prime ${TOP}), riempimento ${fj.length} calcoli (${Object.values(filled.changed).reduce((a, n) => a + n, 0)} voci nuove), liste toccate ${touched.size}`,
    `tempo: ${((Date.now() - t0) / 1000).toFixed(0)} s`,
  )
  return { status: 'updated', classified: c, planned, rankings: out, meta: newMeta, summary }
}

const countBy = (xs: string[]) => xs.reduce<Record<string, number>>((a, x) => ({ ...a, [x]: (a[x] ?? 0) + 1 }), {})

/**
 * --backfill-builds: ricerca completa di ogni voce senza build, dal suo livello e senza ricerche in più (rifà
 * l'ultima ricerca della classifica), e impronte dei dati attuali. La classifica deve essere dei dati attuali.
 */
export async function backfillBuilds(data: GameData, rankings: Rankings, finals: string[], run: UpdateInput['run'], engine?: string, meta?: RankMeta | null): Promise<{ rankings: Rankings; meta: RankMeta; jobs: number; maxDelta: number }> {
  if (rankings.dataVersion !== data.version) throw new Error(`--backfill-builds: classifica dei dati ${rankings.dataVersion}, dati attuali ${data.version}`)
  const out = clone(rankings)
  const jobs: Job[] = []
  for (const [map, byTier] of Object.entries(out.maps)) {
    for (const [tier, byObj] of Object.entries(byTier)) {
      for (const o of OBJ) {
        if (o === 'survival' && Number(tier) !== DEFAULT_TIER) continue
        for (const e of byObj[o]) if (!e.build) jobs.push({ mon: e.mon, map, tier: Number(tier), objective: o, level: e.level ?? ENDGAME_LEVEL })
      }
    }
  }
  const rows = await run(jobs.map(job => ({ jobs: [job], fast: false, passes: 0 })))
  let maxDelta = 0
  for (const r of rows) {
    const list = out.maps[r.map]![String(r.tier)]![r.objective]
    const i = list.findIndex(e => e.mon === r.mon)
    if (i < 0) continue
    const e = toEntry(r)
    maxDelta = Math.max(maxDelta, Math.abs(e.score - list[i]!.score))
    list[i] = { ...e, ...(list[i]!.screenScore !== undefined ? { screenScore: list[i]!.screenScore } : {}) }
  }
  for (const byTier of Object.values(out.maps)) for (const byObj of Object.values(byTier)) for (const o of OBJ) byObj[o].sort((a, b) => b.score - a.score || a.mon.localeCompare(b.mon))
  syncSurvival(out.maps)
  out.generatedAt = new Date().toISOString()
  const base = metaOf(data, meta?.reserve ?? {}, finals, meta?.timing)
  return { rankings: out, meta: engine === undefined ? base : { ...base, fingerprints: fingerprints(data, engine) }, jobs: jobs.length, maxDelta }
}

/** Argomenti della riga di comando. */
export function parseUpdateArgs(argv: string[]): { pos: string[]; dryRun: boolean; forcePartial: boolean; backfill: boolean; k: number; margin: number; rankings: string } {
  const pos: string[] = []
  let dryRun = false, forcePartial = false, backfill = false, k = FILL_K, margin = SWAP_MARGIN, rankings = 'data/rankings.json'
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--dry-run') dryRun = true
    else if (a === '--force-partial') forcePartial = true
    else if (a === '--backfill-builds') backfill = true
    else if (a === '--k') { k = Number(argv[++i]); if (!Number.isInteger(k) || k < 1) throw new Error(`--k: valore non valido «${argv[i] ?? ''}»`) }
    else if (a === '--margin') { margin = Number(argv[++i]); if (!(margin >= 0)) throw new Error(`--margin: valore non valido «${argv[i] ?? ''}»`) }
    else if (a === '--rankings') { rankings = argv[++i] ?? ''; if (!rankings) throw new Error('--rankings: manca il file') }
    else pos.push(a)
  }
  return { pos, dryRun, forcePartial, backfill, k, margin, rankings }
}

async function main() {
  const a = parseUpdateArgs(process.argv.slice(2))
  const [extraPath, procArg] = a.pos
  if (!extraPath) throw new Error('manca analysis-extra.json')
  const procs = Math.max(1, Number(procArg) || 4)
  const data = gameData()
  const finals = finalForms((JSON.parse(readFileSync(extraPath, 'utf8')) as { evo: Evo[] }).evo, data)
  const rankings = JSON.parse(readFileSync(a.rankings, 'utf8')) as Rankings
  let meta: RankMeta | null = null
  try { meta = JSON.parse(readFileSync(metaPathOf(a.rankings), 'utf8')) as RankMeta } catch { meta = null }
  const run = (tasks: Task[]) => pool(procs, tasks)
  const engine = engineHash()
  const t0 = Date.now()
  if (a.backfill) {
    if (a.dryRun) { console.log('--backfill-builds con --dry-run: nulla da mostrare oltre al numero di voci'); }
    const b = await backfillBuilds(data, rankings, finals, run, engine, meta)
    writeStore(a.rankings, b.rankings, b.meta)
    console.log(`${a.rankings}: ${b.jobs} build salvate in ${((Date.now() - t0) / 1000).toFixed(0)} s (scarto massimo del punteggio ${b.maxDelta.toFixed(4)})`)
    return
  }
  if (!meta) throw new Error(`${metaPathOf(a.rankings)} assente: la classifica non ha le impronte dei dati (prima --backfill-builds o il calcolo completo)`)
  const r = await updateRankings({ data, rankings, meta, finals, run, engine, procs, k: a.k, margin: a.margin, forcePartial: a.forcePartial, dryRun: a.dryRun, log: s => console.log(s) })
  for (const line of r.summary) console.log(line)
  if (a.dryRun) for (const p of r.planned) console.log(`  ${p.job.map} ${p.job.tier} ${p.job.objective} ${p.job.mon}: ${p.why}`)
  if (r.status === 'updated') writeStore(a.rankings, r.rankings, r.meta)
  if (r.status === 'full-required' || r.status === 'needs-backfill') process.exitCode = 2
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(e => { console.error(e); process.exit(1) })
}
