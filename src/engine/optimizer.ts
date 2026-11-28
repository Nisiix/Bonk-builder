import { FUSION_IS_ESTIMATED, FUSION_MAX_STARS } from './combat'
import type { Unmodeled } from './effects'
import { MAX_UNIONS, evaluate, scoreTotal, scoreWithUnmodeled, validUnions } from './objectives'
import type { ScoreBreakdown } from './objectives'
import { translate } from './i18n'
import { MOVE_LEVEL } from './stats'
import type { Build, GameData, ItemDef, Objective, RelicDef, VitaminDef } from './types'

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

/** Vitamine distinte (gioco): 3 slot, +1 per livello del potenziamento "slot-vit" del Laboratorio. */
export const VITAMIN_BASE_SLOTS = 3
/** Livello massimo di una vitamina (gioco; 12 con l'Éter Máximo, non modellato). */
export const VITAMIN_MAX_LEVEL = 10
/** Livelli aggiunti per volta nella ricerca delle vitamine (l'ultimo passo prende il resto). */
export const VITAMIN_STEP = 2
/** Vitamine candidate dopo la potatura (come ITEM_CANDIDATES). */
export const VITAMIN_CANDIDATES = 8

/** Slot delle vitamine della build. */
export function vitaminSlots(data: GameData, labMax?: boolean): number {
  return VITAMIN_BASE_SLOTS + (labMax ? data.lab?.find(u => u.key === 'slot-vit')?.max ?? 0 : 0)
}

/** Vitamine che l'ottimizzatore può scegliere: tutte tranne il Dado Trucado (statistica a caso). */
export const vitaminChoices = (data: GameData): VitaminDef[] => (data.vitamins ?? []).filter(v => !v.dice)

/** Subite di livello fino a `level`: una scelta per livello dal livello 1. */
export const levelUps = (level: number): number => Math.max(0, Math.floor(level) - 1)

/**
 * Scelte di livello spese per le mosse di una build di fine partita: ogni mossa imparata tranne quella
 * iniziale (1 scelta) e i suoi MOVE_LEVEL − 1 miglioramenti fino al livello massimo (le fusioni partono
 * da due mosse al massimo). Le Unioni non costano scelte (si fanno alla Macchina di Bill).
 */
export const movePicks = (moveCount: number): number => (moveCount > 0 ? moveCount - 1 + moveCount * (MOVE_LEVEL - 1) : 0)

/** Scelte di livello spese per i ★ delle fusioni (ogni ★ oltre il primo = una carta di miglioramento). */
export const starPicks = (fusionStars: Record<string, number> | undefined): number =>
  Object.values(fusionStars ?? {}).reduce((a, n) => a + Math.max(0, Math.min(FUSION_MAX_STARS, n) - 1), 0)

/** Livelli di vitamina possibili: le scelte di livello avanzate dalle mosse, al più slot × livello massimo. */
export function vitaminLevelBudget(level: number, moveCount: number, slots: number): number {
  return Math.max(0, Math.min(slots * VITAMIN_MAX_LEVEL, levelUps(level) - movePicks(moveCount)))
}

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
  doses: number[] // livelli per vitamina; indice = posizione in Ctx.vitamins
  stars: number[] // ★ di ogni Unione (stesso ordine di `unions`), 1–FUSION_MAX_STARS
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
  /** Vitamine sceglibili e loro slot. */
  vitamins: VitaminDef[]
  vitSlots: number
  /** Slot delle mosse. */
  slots: number
  /** Candidati esclusi perché non valutabili (vedi OptimizeResult.excluded), per chiave sorgente+motivo. */
  excluded: Map<string, Unmodeled>
}

const cmp = (a: State, b: State): number =>
  (b.score - a.score) || (a.size - b.size) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)

function toBuild(ctx: Ctx, s: Pick<State, 'moves' | 'unions' | 'items' | 'relics' | 'doses' | 'stars'>): Build {
  const vitamins: Record<string, number> = {}
  ctx.vitamins.forEach((v, i) => { if (s.doses[i] > 0) vitamins[v.key] = s.doses[i] })
  const fusionStars: Record<string, number> = {}
  s.unions.forEach((u, i) => { if ((s.stars[i] ?? 1) > 1) fusionStars[`${u[0]}+${u[1]}`] = s.stars[i]! })
  return {
    monKey: ctx.monKey, level: ctx.level,
    ...(ctx.map ? { map: ctx.map } : {}), ...(ctx.labMax ? { labMax: true } : {}),
    moves: [...s.moves], unions: s.unions.map(u => [u[0], u[1]]), items: { ...s.items }, relics: [...s.relics], vitamins,
    ...(Object.keys(fusionStars).length ? { fusionStars } : {}),
  }
}

type Draft = Pick<State, 'moves' | 'unions' | 'items' | 'copies' | 'relics' | 'doses' | 'stars'>

/** Unioni nuove: ogni fusione riparte da ★1. */
const withUnions = <T extends Draft>(d: T, unions: [string, string][]): T => ({ ...d, unions, stars: unions.map(() => 1) })

function keyOf(d: Draft): string {
  const items = Object.keys(d.items).sort().map(k => `${k}*${d.items[k]}`).join(',')
  return `${d.moves.join(',')}|${d.unions.map(u => `${u[0]}+${u[1]}`).join(',')}|${items}|${d.relics.join(',')}|${d.doses.join(',')}|${d.stars.join(',')}`
}

function finish(ctx: Ctx, d: Draft, key: string): State {
  const raw = scoreTotal(toBuild(ctx, d), ctx.data, ctx.objective)
  const size = d.moves.length + d.unions.length + d.copies + d.relics.length + d.doses.reduce((a, n) => a + n, 0) + d.stars.reduce((a, n) => a + n - 1, 0)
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

/**
 * Selezione per numero di mosse: i migliori `width` stati per ogni numero di mosse. Le mosse si scelgono prima
 * delle vitamine e dei ★, quindi una mossa in più sembrerebbe sempre meglio: ogni numero di mosse arriva fino
 * al completamento, dove compete con le scelte di livello che lascia libere.
 */
function selectPerCount(pool: Map<string, State>, width: number): State[] {
  const by = new Map<number, State[]>()
  for (const s of pool.values()) { const g = by.get(s.moves.length); if (g) g.push(s); else by.set(s.moves.length, [s]) }
  return [...by.values()].flatMap(g => g.sort(cmp).slice(0, width)).sort(cmp)
}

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

/** Turni di fasi 3–4 (mossa in più + Unione in più): con 4 slot e 49 scelte bastano due. */
export const EXTRA_MOVE_ROUNDS = 2

/** Le Unioni dello stato sono tutte fusioni valide (nessuna fusione ripetuta, mosse distinte). */
function unionsOk(ctx: Ctx, d: Draft): boolean {
  if (!d.unions.length) return true
  return d.unions.length <= MAX_UNIONS && validUnions(toBuild(ctx, { ...d, doses: [] }), ctx.data).length === d.unions.length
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

/**
 * Scelte di livello ancora libere: le subite di livello meno le mosse (al livello massimo), i ★ delle fusioni
 * e i livelli di vitamina già presi. Mosse, ★ e vitamine competono per lo stesso budget.
 */
const picksLeft = (ctx: Ctx, s: Draft) =>
  levelUps(ctx.level) - movePicks(s.moves.length) - s.stars.reduce((a, n) => a + n - 1, 0) - s.doses.reduce((a, n) => a + n, 0)
/** Livelli di vitamina ancora disponibili per lo stato. */
const vitRoom = (ctx: Ctx, s: Draft) =>
  Math.min(picksLeft(ctx, s), vitaminLevelBudget(ctx.level, s.moves.length, ctx.vitSlots) - s.doses.reduce((a, n) => a + n, 0))

/**
 * Variante con le fusioni al massimo dei ★ che il budget permette (in ordine): il valore di una fusione si vede
 * soprattutto con i ★, che però arrivano solo al completamento; offrendo anche questa variante nelle fasi
 * delle Unioni la fusione non viene scartata prima.
 */
function maxStars(ctx: Ctx, d: Draft): Draft {
  let left = picksLeft(ctx, d)
  const stars = d.stars.map(x => { const n = Math.max(0, Math.min(FUSION_MAX_STARS - x, left)); left -= n; return x + n })
  return { ...d, stars }
}

/** ★ aggiunti per volta (l'ultimo passo prende il resto). */
export const STAR_STEP = 2
/** Aggiunge STAR_STEP ★ (o il resto del budget) alla fusione `i`, mai oltre FUSION_MAX_STARS. */
function addStars(ctx: Ctx, s: Draft, i: number): Draft | null {
  const have = s.stars[i]
  if (have === undefined) return null
  const n = Math.min(STAR_STEP, FUSION_MAX_STARS - have, picksLeft(ctx, s))
  if (n < 1) return null
  return { ...s, stars: s.stars.map((x, j) => (j === i ? x + n : x)) }
}

/**
 * Aggiunge VITAMIN_STEP livelli (o il resto del budget) alla vitamina `i`: nuova solo se c'è uno slot libero,
 * mai oltre VITAMIN_MAX_LEVEL.
 */
function addVitamin(ctx: Ctx, s: Draft, i: number): Draft | null {
  const have = s.doses[i]
  if (have === 0 && s.doses.filter(n => n > 0).length >= ctx.vitSlots) return null
  const n = Math.min(VITAMIN_STEP, VITAMIN_MAX_LEVEL - have, vitRoom(ctx, s))
  if (n < 1) return null
  return { ...s, doses: s.doses.map((x, j) => (j === i ? x + n : x)) }
}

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

  // Scelte di livello avanzate: livelli di vitamina (a passi di VITAMIN_STEP) e ★ delle fusioni (a passi di
  // STAR_STEP) competono per lo stesso budget, finché ce n'è (tenere il genitore = fermarsi).
  const idx = ctx.vitamins.map((v, i) => ({ key: v.key, i }))
  const vits = rank(ctx, beam, idx, (s, c) => addVitamin(ctx, s, c.i), VITAMIN_CANDIDATES)
  const maxRounds = Math.ceil((ctx.vitSlots * VITAMIN_MAX_LEVEL) / VITAMIN_STEP) + MAX_UNIONS * Math.ceil((FUSION_MAX_STARS - 1) / STAR_STEP)
  for (let round = 0; round < maxRounds; round++) {
    const pool = seed(beam)
    let added = false
    for (const p of beam) {
      for (const c of vits) { const d = addVitamin(ctx, p, c.i); if (d) { offer(ctx, pool, d); added = true } }
      for (let i = 0; i < p.stars.length; i++) { const d = addStars(ctx, p, i); if (d) { offer(ctx, pool, d); added = true } }
    }
    if (!added) break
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
function planSteps(data: GameData, build: Build, score: ScoreBreakdown, objective: Objective, owned: Set<string>): PlanStep[] {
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
    const st = build.fusionStars?.[k] ?? 1
    const stars = st > 1 ? `★${st} (${st - 1} ${st - 1 === 1 ? 'scelta' : 'scelte'} di livello) · ` : ''
    raw.push({ kind: 'union', key: k, d: delta.get(k) ?? 0, why: stars + gain(k, FUSION_IS_ESTIMATED ? ' (fusione stimata)' : '') })
  }
  for (const [k, n] of Object.entries(build.items)) {
    const copies = `${n} ${n === 1 ? 'copia' : 'copie'} · ${owned.has(k) ? 'già posseduto · ' : ''}`
    raw.push({ kind: 'item', key: k, d: delta.get(k) ?? 0, why: copies + gain(k) })
  }
  for (const k of build.relics) raw.push({ kind: 'relic', key: k, d: delta.get(k) ?? 0, why: gain(k) })
  for (const [k, n] of Object.entries(build.vitamins)) {
    if (!(n > 0)) continue
    const v = data.vitamins?.find(x => x.key === k)
    const src = `vitamin:${k}`
    const name = v ? translate(v.name, data.dict ?? {}).text : k
    raw.push({ kind: 'vitamin', key: k, d: delta.get(src) ?? 0, why: `${n} ${n === 1 ? 'livello' : 'livelli'} di ${name} (rarità comune) · ${gain(src)}` })
  }

  raw.sort((x, y) => (y.d - x.d) || (kindRank[x.kind] - kindRank[y.kind]) || (x.key < y.key ? -1 : x.key > y.key ? 1 : 0))
  return raw.map(({ kind, key, why }, i) => ({ order: i + 1, kind, key, why }))
}

/**
 * Ricerca a fascio (beam search) a fasi: mosse dalle `learnable` → Unioni → strumenti per rarità
 * decrescente (max 6 copie) → Reliquie (max 3) → livelli di vitamina e ★ delle fusioni, completata a parte
 * per ogni numero di mosse (mosse, ★ e vitamine spendono le stesse scelte di livello). A ogni fase restano i migliori `beamWidth`
 * stati secondo scoreTotal; pareggi risolti con meno elementi, poi chiave canonica (deterministico).
 */
export function optimize(data: GameData, req: OptimizeRequest): OptimizeResult {
  const mon = data.mons.find(m => m.key === req.monKey)
  if (!mon) throw new Error(`Pokémon sconosciuto: "${req.monKey}"`)
  const width = Number.isFinite(req.beamWidth) ? Math.max(1, Math.floor(req.beamWidth!)) : DEFAULT_BEAM_WIDTH
  const moveKeys = new Set(data.moves.map(m => m.key))
  const learnable = [...new Set(mon.learnable)].filter(k => moveKeys.has(k)).sort()
  const slots = Math.min(req.fourthSlot || req.labMax ? MOVE_SLOTS_WITH_LAB : MOVE_SLOTS, learnable.length)
  const ctx: Ctx = {
    data, objective: req.objective, monKey: mon.key, level: req.level, map: req.map, labMax: req.labMax, excluded: new Map(),
    vitamins: vitaminChoices(data), vitSlots: vitaminSlots(data, req.labMax), slots,
  }

  const itemKeys = new Set(data.items.map(i => i.key))
  const owned = [...new Set(req.ownedItems ?? [])].sort()
  for (const k of owned) if (!itemKeys.has(k)) throw new Error(`Strumento sconosciuto: "${k}"`)
  if (owned.length > MAX_ITEM_COPIES) throw new Error(`Puoi avere al massimo ${MAX_ITEM_COPIES} copie di strumenti: ne hai indicati ${owned.length}`)


  // Gli strumenti posseduti sono nella build fin dall'inizio: influenzano anche la scelta delle mosse.
  const rootDraft: Draft = {
    moves: [], unions: [], items: Object.fromEntries(owned.map(k => [k, 1])), copies: owned.length, relics: [], doses: ctx.vitamins.map(() => 0), stars: [],
  }
  let beam = [finish(ctx, rootDraft, keyOf(rootDraft))]

  // Fase 1: mosse (tutti gli slot che le scelte di livello permettono, almeno una: quella iniziale). Si tengono
  // gli stati di ogni numero di mosse (selectPerCount): meno mosse lasciano scelte di livello per vitamine e ★.
  let firstMoves = 1
  while (firstMoves < slots && movePicks(firstMoves + 1) <= levelUps(req.level)) firstMoves++
  const keepFrom = 1
  const perCount = Math.max(1, Math.ceil(width / 2))
  for (let i = 0; i < firstMoves; i++) {
    const pool = i >= keepFrom ? seed(beam) : new Map<string, State>()
    for (const p of beam) for (const k of learnable) if (!p.moves.includes(k)) offer(ctx, pool, { ...p, moves: insertSorted(p.moves, k) })
    beam = i >= keepFrom ? selectPerCount(pool, perCount) : select(pool, width)
  }

  // Fase 2: Unioni (anche nessuna). Ogni Unione è una fusione che occupa UN solo slot: le due mosse
  // d'origine spariscono e lo slot liberato può accogliere un'altra mossa (fase 3), che a sua volta può
  // finire in un'Unione (fase 4). Limiti: le scelte di livello (movePicks ≤ levelUps) e MAX_UNIONS.
  {
    const pool = seed(beam)
    for (const p of beam) for (const unions of matchings(p.moves)) {
      const d = withUnions(p, unions)
      if (unionsOk(ctx, d)) { offer(ctx, pool, d); offer(ctx, pool, maxStars(ctx, d)) }
    }
    beam = selectPerCount(pool, perCount)
  }
  for (let round = 0; round < EXTRA_MOVE_ROUNDS; round++) {
    // Fase 3: una mossa in più in uno slot liberato (tenere il genitore = fermarsi).
    let pool = seed(beam)
    for (const p of beam) {
      if (p.moves.length - p.unions.length >= slots || movePicks(p.moves.length + 1) > levelUps(ctx.level)) continue
      for (const k of learnable) if (!p.moves.includes(k)) offer(ctx, pool, { ...p, moves: insertSorted(p.moves, k) })
    }
    beam = selectPerCount(pool, perCount)
    // Fase 4: un'Unione in più tra due mosse non ancora unite.
    pool = seed(beam)
    for (const p of beam) {
      if (p.unions.length >= MAX_UNIONS) continue
      const free = p.moves.filter(k => !p.unions.some(u => u.includes(k)))
      for (let i = 0; i < free.length; i++) for (let j = i + 1; j < free.length; j++) {
        const d = withUnions(p, [...p.unions, [free[i], free[j]] as [string, string]].sort((x, y) => (x.join('+') < y.join('+') ? -1 : 1)))
        if (unionsOk(ctx, d)) { offer(ctx, pool, d); offer(ctx, pool, maxStars(ctx, d)) }
      }
    }
    beam = selectPerCount(pool, perCount)
  }
  const unionBeam = beam

  // Completamento (strumenti, Reliquie, vitamine e ★) separato per ogni numero di mosse: così una mossa in
  // più compete con i livelli di vitamina e i ★ che costa. Poiché le fasi sono golose, il fascio finale
  // tende a contenere un solo insieme di mosse per numero: si completano a parte, con un fascio ridotto,
  // anche i migliori EXTRA_MOVE_SETS insiemi di mosse rimasti dopo la fase Unioni e assenti dal fascio finale.
  // Il vincitore è il migliore di tutte le build complete.
  const byCount = new Map<number, State[]>()
  for (const st of unionBeam) { const g = byCount.get(st.moves.length); if (g) g.push(st); else byCount.set(st.moves.length, [st]) }
  const countWidth = Math.max(1, Math.ceil(width / Math.max(1, byCount.size)))
  const final = [...byCount.values()].flatMap(g => complete(ctx, g, countWidth))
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

  return { build, steps: planSteps(data, build, score, req.objective, new Set(owned)), score, alternatives, excluded }
}
