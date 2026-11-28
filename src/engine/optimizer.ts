import { FUSION_IS_ESTIMATED } from './combat'
import type { Unmodeled } from './effects'
import { evaluate, scoreTotal, scoreWithUnmodeled } from './objectives'
import type { ScoreBreakdown } from './objectives'
import type { Build, GameData, ItemDef, Objective, RelicDef, StatKey } from './types'

export interface OptimizeRequest {
  monKey: string
  objective: Objective
  level: number
  fourthSlot: boolean
  /** Mappa della partita (GameData.maps): efficacia dei tipi contro i suoi nemici. */
  map?: string
  /** Laboratorio al massimo: statistiche del Laboratorio e 4ª mossa sbloccata. */
  labMax?: boolean
  /** Strumenti già posseduti: entrano nella build con almeno 1 copia ciascuno e non vengono mai tolti. */
  ownedItems?: string[]
  beamWidth?: number
}

export interface PlanStep { order: number; kind: 'move' | 'union' | 'item' | 'relic' | 'vitamin'; key: string; why: string }

export interface OptimizeResult {
  build: Build
  steps: PlanStep[]
  score: ScoreBreakdown
  alternatives: { build: Build; score: ScoreBreakdown }[]
  /**
   * Strumenti e Reliquie scartati dalla potatura perché il loro effetto (tutto o in parte) non è
   * valutabile e la parte valutata non dà guadagno: non sono "inutili", il motore non li sa
   * contare. Mai nella build finale; deduplicati, ordinati per sorgente e motivo.
   */
  excluded: Unmodeled[]
}

export const DEFAULT_BEAM_WIDTH = 200
export const MOVE_SLOTS = 3
export const MOVE_SLOTS_WITH_LAB = 4
export const MAX_ITEM_COPIES = 6
export const MAX_RELICS = 3

/**
 * Potatura dei candidati (per stare nei tempi su dati di dimensioni reali): prima delle fasi
 * strumenti e Reliquie ogni candidato viene provato da solo (1 copia) sui migliori
 * `RANK_SEEDS` stati del fascio; restano solo quelli con guadagno > 0, e di questi i migliori
 * `ITEM_CANDIDATES` / `RELIC_CANDIDATES`. Le mosse non vengono potate.
 */
export const ITEM_CANDIDATES = 24
export const RELIC_CANDIDATES = 16
export const RANK_SEEDS = 5

/** Insiemi di mosse in più da completare a parte (vedi optimize), con fascio beamWidth / ALT_WIDTH_DIVISOR. */
export const EXTRA_MOVE_SETS = 3
export const ALT_WIDTH_DIVISOR = 4

/**
 * Vitamine: i dati di gioco estratti non le contengono.
 * Valori stimati, da verificare con il gioco (statistica e quantità per dose; una statistica per vitamina).
 */
export const VITAMINS = [
  { key: 'hp-up', name: 'PS-Su', stat: 'maxHp', amount: 10 },
  { key: 'protein', name: 'Proteina', stat: 'physical', amount: 0.05 },
  { key: 'calcium', name: 'Calcio', stat: 'special', amount: 0.05 },
  { key: 'iron', name: 'Ferro', stat: 'armor', amount: 2 },
  { key: 'zinc', name: 'Zinco', stat: 'regen', amount: 0.2 },
  { key: 'carbos', name: 'Carburante', stat: 'moveSpeed', amount: 0.03 },
] as const satisfies readonly { key: string; name: string; stat: StatKey; amount: number }[]

/** Dosi di vitamine per partita. Valore stimato, da verificare con il gioco. */
export const VITAMIN_BUDGET = 5

export const OBJECTIVE_LABEL: Record<Objective, string> = {
  survival: 'Sopravvivenza',
  speed: 'Speedrun',
  damage: 'Danno massimo',
}

const EPS = 1e-12

/** Stato parziale del fascio. Tutte le liste sono ordinate: la chiave è canonica. */
interface State {
  moves: string[]
  unions: [string, string][]
  items: Record<string, number>
  copies: number
  relics: string[]
  doses: number[] // indice = posizione in VITAMINS
  size: number
  key: string
  score: number
}

interface Ctx {
  data: GameData
  objective: Objective
  monKey: string
  level: number
  map?: string
  labMax?: boolean
  /** Candidati esclusi perché non valutabili (vedi OptimizeResult.excluded), per chiave sorgente+motivo. */
  excluded: Map<string, Unmodeled>
}

const cmp = (a: State, b: State): number =>
  (b.score - a.score) || (a.size - b.size) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)

function toBuild(ctx: Ctx, s: Pick<State, 'moves' | 'unions' | 'items' | 'relics' | 'doses'>): Build {
  const vitamins: Partial<Record<StatKey, number>> = {}
  VITAMINS.forEach((v, i) => { if (s.doses[i] > 0) vitamins[v.stat] = s.doses[i] * v.amount })
  return {
    monKey: ctx.monKey, level: ctx.level,
    ...(ctx.map ? { map: ctx.map } : {}), ...(ctx.labMax ? { labMax: true } : {}),
    moves: [...s.moves], unions: s.unions.map(u => [u[0], u[1]]), items: { ...s.items }, relics: [...s.relics], vitamins,
  }
}

type Draft = Pick<State, 'moves' | 'unions' | 'items' | 'copies' | 'relics' | 'doses'>

function keyOf(d: Draft): string {
  const items = Object.keys(d.items).sort().map(k => `${k}*${d.items[k]}`).join(',')
  return `${d.moves.join(',')}|${d.unions.map(u => `${u[0]}+${u[1]}`).join(',')}|${items}|${d.relics.join(',')}|${d.doses.join(',')}`
}

function finish(ctx: Ctx, d: Draft, key: string): State {
  const raw = scoreTotal(toBuild(ctx, d), ctx.data, ctx.objective)
  const size = d.moves.length + d.unions.length + d.copies + d.relics.length + d.doses.reduce((a, n) => a + n, 0)
  return { ...d, key, size, score: Number.isNaN(raw) ? -Infinity : raw }
}

/** Valuta `d` e lo aggiunge al pool, solo se non c'è già (deduplica per chiave canonica). */
function offer(ctx: Ctx, pool: Map<string, State>, d: Draft): void {
  const key = keyOf(d)
  if (!pool.has(key)) pool.set(key, finish(ctx, d, key))
}

function select(pool: Map<string, State>, width: number): State[] {
  return [...pool.values()].sort(cmp).slice(0, width)
}

const seed = (beam: State[]) => new Map(beam.map(s => [s.key, s]))

const insertSorted = (xs: string[], x: string) => [...xs, x].sort()

/** Tutti gli abbinamenti non vuoti di coppie disgiunte tra le mosse (ordinate). */
function matchings(moves: string[]): [string, string][][] {
  const out: [string, string][][] = []
  const rec = (rest: string[], acc: [string, string][]) => {
    if (rest.length < 2) { if (acc.length) out.push(acc); return }
    const [first, ...others] = rest
    rec(others, acc)
    others.forEach((f, i) => rec(others.filter((_, j) => j !== i), [...acc, [first, f]]))
  }
  rec(moves, [])
  return out
}

/** Registra in ctx.excluded gli effetti non valutati della sorgente `key` nella build `d`. */
function noteExcluded(ctx: Ctx, d: Draft, key: string): void {
  for (const u of scoreWithUnmodeled(toBuild(ctx, d), ctx.data, ctx.objective).unmodeled) {
    if (u.source === key) ctx.excluded.set(`${u.source}\u0000${u.reason}`, u)
  }
}

/**
 * Guadagno della singola aggiunta di `apply` sui migliori stati; -Infinity se non applicabile.
 * Un candidato applicabile senza guadagno ma con effetti non valutati finisce in ctx.excluded.
 */
function rank<T extends { key: string }>(ctx: Ctx, beam: State[], cands: T[], apply: (s: State, c: T) => Draft | null, limit: number): T[] {
  const top = beam.slice(0, RANK_SEEDS)
  const scored = cands.map(c => {
    let gain = -Infinity
    let probe: Draft | null = null
    for (const s of top) {
      const d = apply(s, c)
      if (!d) continue
      probe ??= d
      gain = Math.max(gain, finish(ctx, d, '').score - s.score)
    }
    if (probe && !(gain > EPS)) noteExcluded(ctx, probe, c.key)
    return { c, gain }
  })
  return scored
    .filter(x => x.gain > EPS)
    .sort((a, b) => (b.gain - a.gain) || (a.c.key < b.c.key ? -1 : a.c.key > b.c.key ? 1 : 0))
    .slice(0, limit)
    .map(x => x.c)
}

const addItem = (s: State, it: ItemDef, n: number): Draft | null => {
  const room = Math.min(it.max - (s.items[it.key] ?? 0), MAX_ITEM_COPIES - s.copies)
  if (n < 1 || n > room) return null
  return { ...s, items: { ...s.items, [it.key]: (s.items[it.key] ?? 0) + n }, copies: s.copies + n }
}

const addRelic = (s: State, r: RelicDef): Draft | null =>
  s.relics.length >= MAX_RELICS || s.relics.includes(r.key) ? null : { ...s, relics: insertSorted(s.relics, r.key) }

/** Fasi strumenti → Reliquie → vitamine, a partire da `seeds` (ordinati). Ritorna il fascio finale ordinato. */
function complete(ctx: Ctx, seeds: State[], width: number): State[] {
  const { data } = ctx
  let beam = seeds.slice(0, width)

  // Strumenti, per rarità decrescente: per ogni strumento, 0..k copie aggiunte.
  const items = rank(ctx, beam, data.items, (s, it) => addItem(s, it, 1), ITEM_CANDIDATES)
    .sort((a, b) => (b.rarity - a.rarity) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  for (const it of items) {
    const pool = seed(beam)
    for (const p of beam) for (let n = 1; ; n++) {
      const d = addItem(p, it, n)
      if (!d) break
      offer(ctx, pool, d)
    }
    beam = select(pool, width)
  }

  // Reliquie: fino a MAX_RELICS distinte, una per giro (tenere il genitore = fermarsi).
  const relics = rank(ctx, beam, data.relics, addRelic, RELIC_CANDIDATES)
  for (let round = 0; round < MAX_RELICS; round++) {
    const pool = seed(beam)
    for (const p of beam) for (const r of relics) { const d = addRelic(p, r); if (d) offer(ctx, pool, d) }
    beam = select(pool, width)
  }

  // Vitamine: fino a VITAMIN_BUDGET dosi, una per giro.
  for (let round = 0; round < VITAMIN_BUDGET; round++) {
    const pool = seed(beam)
    for (const p of beam) {
      if (p.doses.reduce((a, n) => a + n, 0) >= VITAMIN_BUDGET) continue
      VITAMINS.forEach((_, i) => offer(ctx, pool, { ...p, doses: p.doses.map((n, j) => (j === i ? n + 1 : n)) }))
    }
    beam = select(pool, width)
  }
  return beam
}

export function fmtPct(delta: number): string {
  const p = (Math.exp(delta) - 1) * 100
  if (p > 999) return 'oltre +999%'
  const abs = Math.abs(p)
  const txt = abs >= 10 ? String(Math.round(abs)) : (Math.round(abs * 10) / 10).toFixed(1).replace('.', ',')
  const zero = txt === '0' || txt === '0,0'
  return `${p < 0 && !zero ? '−' : '+'}${txt}%`
}

/**
 * Un passo per elemento scelto, ordinati per guadagno marginale decrescente.
 * Guadagno = contributo di evaluate() (punteggio con l'elemento − punteggio senza).
 * Il punteggio è Σ peso·ln(asse) con pesi che sommano a 1, quindi e^Δ − 1 è la variazione
 * relativa della media geometrica pesata degli assi: `why` la mostra come "+X% punteggio <obiettivo>".
 * Effetti non modellati (score.unmodeled per la stessa sorgente): mai mostrati come 0.
 * Se il guadagno calcolato è nullo → "non valutato: <motivo>" al posto della percentuale;
 * altrimenti la percentuale copre solo la parte modellata → " · parte non valutata (<motivo>)".
 */
function planSteps(build: Build, score: ScoreBreakdown, objective: Objective, owned: Set<string>): PlanStep[] {
  const delta = new Map(score.contributions.map(c => [c.source, c.delta]))
  const reasons = new Map<string, string[]>()
  for (const u of score.unmodeled) {
    const list = reasons.get(u.source) ?? []
    if (!list.includes(u.reason)) list.push(u.reason)
    reasons.set(u.source, list)
  }
  const label = OBJECTIVE_LABEL[objective]
  const estimated = new Set(score.estimatedSources)
  /**
   * `note` va dopo la percentuale (es. "(fusione stimata)"; " (stima)" per gli effetti speciali con
   * costanti provvisorie) e cade se l'effetto è del tutto non valutato.
   */
  const gain = (source: string, note = '') => {
    const d = delta.get(source) ?? 0
    const why = reasons.get(source)
    if (why && Math.abs(d) < 1e-9) return `non valutato: ${why.join('; ')}`
    const pct = `${fmtPct(d)} punteggio ${label}${note}${estimated.has(source) ? ' (stima)' : ''}`
    return why ? `${pct} · parte non valutata (${why.join('; ')})` : pct
  }
  const kindRank = { move: 0, union: 1, item: 2, relic: 3, vitamin: 4 }
  const raw: (Omit<PlanStep, 'order'> & { d: number })[] = []

  for (const k of build.moves) raw.push({ kind: 'move', key: k, d: delta.get(k) ?? 0, why: gain(k) })
  for (const [a, b] of build.unions) {
    const k = `${a}+${b}`
    raw.push({ kind: 'union', key: k, d: delta.get(k) ?? 0, why: gain(k, FUSION_IS_ESTIMATED ? ' (fusione stimata)' : '') })
  }
  for (const [k, n] of Object.entries(build.items)) {
    const copies = `${n} ${n === 1 ? 'copia' : 'copie'} · ${owned.has(k) ? 'già posseduto · ' : ''}`
    raw.push({ kind: 'item', key: k, d: delta.get(k) ?? 0, why: copies + gain(k) })
  }
  for (const k of build.relics) raw.push({ kind: 'relic', key: k, d: delta.get(k) ?? 0, why: gain(k) })
  for (const v of VITAMINS) {
    const amount = build.vitamins[v.stat]
    if (!amount) continue
    const n = Math.round(amount / v.amount)
    const src = `vitamin:${v.stat}`
    raw.push({ kind: 'vitamin', key: v.stat, d: delta.get(src) ?? 0, why: `${n} ${n === 1 ? 'dose' : 'dosi'} di ${v.name} · ${gain(src)} (stima)` })
  }

  raw.sort((x, y) => (y.d - x.d) || (kindRank[x.kind] - kindRank[y.kind]) || (x.key < y.key ? -1 : x.key > y.key ? 1 : 0))
  return raw.map(({ kind, key, why }, i) => ({ order: i + 1, kind, key, why }))
}

/**
 * Ricerca a fascio (beam search) a fasi: mosse dalle `learnable` → Unioni → strumenti per rarità
 * decrescente (max 6 copie) → Reliquie (max 3) → vitamine. A ogni fase restano i migliori `beamWidth`
 * stati secondo scoreTotal; pareggi risolti con meno elementi, poi chiave canonica (deterministico).
 */
export function optimize(data: GameData, req: OptimizeRequest): OptimizeResult {
  const mon = data.mons.find(m => m.key === req.monKey)
  if (!mon) throw new Error(`Pokémon sconosciuto: "${req.monKey}"`)
  const width = Number.isFinite(req.beamWidth) ? Math.max(1, Math.floor(req.beamWidth!)) : DEFAULT_BEAM_WIDTH
  const ctx: Ctx = { data, objective: req.objective, monKey: mon.key, level: req.level, map: req.map, labMax: req.labMax, excluded: new Map() }

  const itemKeys = new Set(data.items.map(i => i.key))
  const owned = [...new Set(req.ownedItems ?? [])].sort()
  for (const k of owned) if (!itemKeys.has(k)) throw new Error(`Strumento sconosciuto: "${k}"`)
  if (owned.length > MAX_ITEM_COPIES) throw new Error(`Puoi avere al massimo ${MAX_ITEM_COPIES} copie di strumenti: ne hai indicati ${owned.length}`)

  const moveKeys = new Set(data.moves.map(m => m.key))
  const learnable = [...new Set(mon.learnable)].filter(k => moveKeys.has(k)).sort()
  const slots = Math.min(req.fourthSlot || req.labMax ? MOVE_SLOTS_WITH_LAB : MOVE_SLOTS, learnable.length)

  // Gli strumenti posseduti sono nella build fin dall'inizio: influenzano anche la scelta delle mosse.
  const rootDraft: Draft = {
    moves: [], unions: [], items: Object.fromEntries(owned.map(k => [k, 1])), copies: owned.length, relics: [], doses: VITAMINS.map(() => 0),
  }
  let beam = [finish(ctx, rootDraft, keyOf(rootDraft))]

  // Fase 1: mosse (sempre tutti gli slot disponibili).
  for (let i = 0; i < slots; i++) {
    const pool = new Map<string, State>()
    for (const p of beam) for (const k of learnable) if (!p.moves.includes(k)) offer(ctx, pool, { ...p, moves: insertSorted(p.moves, k) })
    beam = select(pool, width)
  }

  // Fase 2: Unioni (anche nessuna).
  {
    const pool = seed(beam)
    for (const p of beam) for (const unions of matchings(p.moves)) offer(ctx, pool, { ...p, unions })
    beam = select(pool, width)
  }
  const unionBeam = beam

  // Fasi 3–5 sul fascio intero. Poiché le fasi sono golose (le mosse si scelgono senza strumenti),
  // dopo strumenti e Reliquie il fascio tende a contenere un solo insieme di mosse: si completano
  // a parte, con un fascio ridotto, anche i migliori EXTRA_MOVE_SETS insiemi di mosse rimasti dopo
  // la fase Unioni e assenti dal fascio finale. Il vincitore è il migliore di tutte le build complete.
  const final = complete(ctx, unionBeam, width)
  const movesOf = (s: State) => s.moves.join(',')
  const present = new Set(final.map(movesOf))
  const groups = new Map<string, State[]>()
  for (const s of unionBeam) {
    const ms = movesOf(s)
    if (present.has(ms)) continue
    if (!groups.has(ms)) {
      if (groups.size === EXTRA_MOVE_SETS) continue
      groups.set(ms, [])
    }
    groups.get(ms)!.push(s)
  }
  const altWidth = Math.max(1, Math.ceil(width / ALT_WIDTH_DIVISOR))
  const all = [...final, ...[...groups.values()].flatMap(g => complete(ctx, g, altWidth))].sort(cmp)
  const best = all[0]
  const build = toBuild(ctx, best)
  const score = evaluate(build, data, req.objective)

  // Alternative: le 2 migliori build complete con insiemi di mosse diversi (dal vincitore e tra loro).
  const seen = new Set([movesOf(best)])
  const alts: State[] = []
  for (const s of all) {
    if (alts.length === 2) break
    if (seen.has(movesOf(s))) continue
    seen.add(movesOf(s))
    alts.push(s)
  }
  const alternatives = alts.map(s => {
    const b = toBuild(ctx, s)
    return { build: b, score: evaluate(b, data, req.objective) }
  })

  const inBuild = new Set([...Object.keys(build.items), ...build.relics])
  const excluded = [...ctx.excluded.entries()]
    .filter(([, u]) => !inBuild.has(u.source))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, u]) => ({ source: u.source, reason: u.reason }))

  return { build, steps: planSteps(build, score, req.objective, new Set(owned)), score, alternatives, excluded }
}
