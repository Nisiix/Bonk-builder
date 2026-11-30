import { FUSION_IS_ESTIMATED, FUSION_MAX_STARS } from './combat'
import type { Unmodeled } from './effects'
import { CLASSIC_BLESSING_ELEMENTS, chooseBlessings, emptyAdvice, phaseBlessingKeys, withBlessings } from './blessings'
import type { BlessingAdvice, BlessingChoice } from './blessings'
import { DEATH_PENALTY, KO_DEATH, KO_SEARCH_KILLS, KO_SEARCH_SURVIVE, MAX_UNIONS, PRESSURE_SOURCE, buildStats, economyOf, endlessProbe, evaluate, moveLevelOf, phasedRun, withPhasedRun, scoreTotal, scoreWithUnmodeled, validUnions } from './objectives'
import type { DeathGuide, ScoreBreakdown } from './objectives'
import { translate } from './i18n'
import { KO_LOW_SHARE, levelFromXp } from './economy'
import { planPhases } from './phases'
import type { BuildPhase, PhaseOpts } from './phases'
import { SPEED_PLAN_FAILED, growthRun, speedBlessings, speedPhases, speedPlan, speedPlanData, speedRunAt, withSpeedPlan } from './speedplan'
import type { BlessingCost, SpeedPlan } from './speedplan'
import { learnableAt, leagueOnly } from './learn'
import type { LearnOpts } from './learn'
import { chooseMapPicks, mapAdviceOf, withMapPicks } from './mapchoices'
import { mapPicksUpTo } from './mapmods'
import type { MapAdvice, MapCtx } from './mapchoices'
import { MOVE_LEVEL } from './stats'
import type { BlessingZone, Build, GameData, ItemDef, Objective, RelicDef, VitaminDef } from './types'

export interface OptimizeRequest {
  monKey: string
  objective: Objective
  level: number
  fourthSlot: boolean
  /** Mappa della partita (GameData.maps): efficacia dei tipi contro i suoi nemici. */
  map?: string
  /** Livello di difficoltà (GameData.difficulties, `tier`); assente = Normale (0), quello predefinito del gioco. */
  difficulty?: number
  /** Laboratorio al massimo: statistiche del Laboratorio e 4ª mossa sbloccata. */
  labMax?: boolean
  /** Strumenti già posseduti: entrano nella build con almeno 1 copia ciascuno e non vengono mai tolti. */
  ownedItems?: string[]
  beamWidth?: number
  /**
   * Livello della build finale dalla partita invece di `level`, che fa da punto di partenza (punto fisso con le
   * bajas della build stessa, vedi optimize): KO a fine zona 3 col percorso delle fasi, Sopravvivenza alla morte
   * nella modalità senza fine, Speedrun all'ingresso del santuario col farm del piano (speedplan.ts).
   */
  levelFromRun?: boolean
  /** Ricerche in più al livello raggiunto (levelFromRun), al più; assente = LEVEL_PASSES. */
  levelPasses?: number
  /** Profilo della ricerca (vedi SearchProfile); assente = «full». */
  profile?: 'full' | 'fast'
  /**
   * Lega completa: si possono imparare anche le mosse del kit degli altri Pokémon della Lega con un tipo in comune
   * (learn.ts). Assente = true (come labMax, il caso del giocatore che ha sbloccato tutto).
   */
  fullLeague?: boolean
  /**
   * Ricerca con le mosse della Lega: 'full' (predefinita) a fascio pieno come quella con le sole mosse proprie;
   * 'fast' a fascio ridotto (LEAGUE_BEAM_DIVISOR) e, in KO e Sopravvivenza, col profilo rapido. 'fast' costa circa
   * come prima della Lega ma perde le build della Lega che solo la ricerca piena trova (vedi leagueReq).
   */
  leagueSearch?: 'full' | 'fast'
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
  /** Fasi della build (Inizio, Metà, Fine partita), vedi phases.ts; vuoto senza mappa. */
  phases: BuildPhase[]
  /** Livello della build finale: dato nella richiesta o dal punto fisso dei KO (levelFromRun). */
  levelBasis: { requested: number; used: number; reached: number | null; fromRun: boolean }
  /**
   * Benedizioni consigliate (blessings.ts): chiavi per priorità, quante in tutto, per fonte e per fase, Porygon. Le
   * benedizioni attese sono anche nella build (`build.blessings`). null senza mappa o simulazione.
   */
  blessings: BlessingAdvice | null
  /** Elementi della mappa consigliati (mapchoices.ts); gli elementi presi sono anche nella build (`build.mapPicks`). null senza mappa. */
  mapAdvice: MapAdvice | null
}

/**
 * Ricerca a fascio (beam), non esaustiva: le combinazioni possibili (mosse × Unioni × strumenti con le copie ×
 * Reliquie × vitamine e livelli) sono troppe da provare tutte (molti miliardi già con poche decine di strumenti),
 * e ogni build va simulata (ondate, boss) in frazioni di millisecondo. A ogni fase si tengono i migliori
 * DEFAULT_BEAM_WIDTH stati (200 di default) e si estendono solo quelli; i candidati sono potati prima (vedi
 * ITEM_CANDIDATES). Gli strumenti e le Reliquie con effetti a runtime (runtime.ts) entrano nella ricerca come
 * gli altri: passano la potatura se il loro guadagno stimato è positivo. Con un fascio più largo (beamWidth) si
 * esplorano più combinazioni a costo di più tempo.
 */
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
 * Scelte di livello spese per mosse ai livelli `levels`: una mossa al livello L costa L scelte (la carta
 * "nuova mossa" e L − 1 miglioramenti), tranne la mossa iniziale, che arriva gratis al livello 1. Le Unioni
 * non costano scelte (si fanno alla Macchina di Bill), ma vogliono le due mosse al livello massimo.
 */
export const levelPicks = (levels: readonly number[]): number => (levels.length ? levels.reduce((a, n) => a + n, 0) - 1 : 0)

/** Scelte di livello per `moveCount` mosse tutte al livello massimo (MOVE_LEVEL). */
export const movePicks = (moveCount: number): number => levelPicks(Array.from({ length: Math.max(0, moveCount) }, () => MOVE_LEVEL))

/** Scelte di livello spese per i ★ delle fusioni (ogni ★ oltre il primo = una carta di miglioramento). */
export const starPicks = (fusionStars: Record<string, number> | undefined): number =>
  Object.values(fusionStars ?? {}).reduce((a, n) => a + Math.max(0, Math.min(FUSION_MAX_STARS, n) - 1), 0)

/**
 * Scelte di livello spese da una build: livelli delle mosse, ★ delle fusioni e livelli di vitamina.
 *
 * Gioco: a ogni subita di livello il mazzo delle offerte ha 2 carte "migliora mossa" per ogni mossa sotto il
 * livello massimo, 2 carte "migliora vitamina" per ogni vitamina posseduta sotto il massimo e, con uno slot
 * libero, le mosse del kit (×3) più a volte altre mosse; il mazzo è mescolato ma la prima carta di mossa va
 * sempre in testa. Quindi un'offerta ha quasi sempre una carta di mossa e, con tre o più vitamine, quasi
 * sempre anche una di vitamina: il motore approssima con la libera scelta di ogni carta.
 */
export function buildPicks(b: Pick<Build, 'moves' | 'moveLevels' | 'fusionStars' | 'vitamins'>): number {
  return levelPicks(b.moves.map(k => moveLevelOf(b, k))) + starPicks(b.fusionStars)
    + Object.values(b.vitamins).reduce((a, n) => a + Math.max(0, n), 0)
}

/** Livelli di vitamina possibili: le scelte di livello avanzate dalle mosse (al livello massimo), al più slot × livello massimo. */
export function vitaminLevelBudget(level: number, moveCount: number, slots: number): number {
  return Math.max(0, Math.min(slots * VITAMIN_MAX_LEVEL, levelUps(level) - movePicks(moveCount)))
}

export const OBJECTIVE_LABEL: Record<Objective, string> = {
  survival: 'Sopravvivenza',
  speed: 'Speedrun',
  damage: 'KO',
}

const EPS = 1e-12

/** Stato parziale del fascio. Tutte le liste sono ordinate: la chiave è canonica. */
interface State {
  moves: string[]
  unions: [string, string][]
  items: Record<string, number>
  copies: number
  relics: string[]
  levels: number[] // livello di ogni mossa (stesso ordine di `moves`), 1–MOVE_LEVEL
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
  difficulty?: number
  labMax?: boolean
  /** Vitamine sceglibili e loro slot. */
  vitamins: VitaminDef[]
  vitSlots: number
  /** Slot delle mosse. */
  slots: number
  /** Mosse apprendibili (ordinate). */
  learnable: string[]
  /** Con mosse della Lega tra le apprendibili: quelle del Pokémon (kit e learnset), vedi selectMoves. */
  own?: Set<string>
  /** Punteggio delle corse KO in cui si muore usato dalla ricerca (vedi optimize). */
  guide: DeathGuide
  /** Candidati esclusi perché non valutabili (vedi OptimizeResult.excluded), per chiave sorgente+motivo. */
  excluded: Map<string, Unmodeled>
  /** Strumenti e Reliquie passati dalla potatura in qualche completamento: candidati degli scambi (polish). */
  itemPool: Set<string>
  relicPool: Set<string>
  profile: SearchProfile
  /** Punteggi già calcolati in questa ricerca, per chiave canonica (lo stesso stato torna in fasi diverse). */
  memo: Map<string, number>
  /** Benedizioni attese di tutte le build della ricerca (scelte per la build migliore, vedi search). */
  blessings?: BlessingZone[]
}

const cmp = (a: State, b: State): number =>
  (b.score - a.score) || (a.size - b.size) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)

function toBuild(ctx: Ctx, s: Pick<State, 'moves' | 'levels' | 'unions' | 'items' | 'relics' | 'doses' | 'stars'>): Build {
  const vitamins: Record<string, number> = {}
  ctx.vitamins.forEach((v, i) => { if (s.doses[i] > 0) vitamins[v.key] = s.doses[i] })
  const fusionStars: Record<string, number> = {}
  s.unions.forEach((u, i) => { if ((s.stars[i] ?? 1) > 1) fusionStars[`${u[0]}+${u[1]}`] = s.stars[i]! })
  const moveLevels: Record<string, number> = {}
  s.moves.forEach((k, i) => { if ((s.levels[i] ?? MOVE_LEVEL) < MOVE_LEVEL) moveLevels[k] = s.levels[i]! })
  return {
    monKey: ctx.monKey, level: ctx.level,
    ...(ctx.map ? { map: ctx.map } : {}), ...(ctx.difficulty ? { difficulty: ctx.difficulty } : {}), ...(ctx.labMax ? { labMax: true } : {}),
    moves: [...s.moves], unions: s.unions.map(u => [u[0], u[1]]), items: { ...s.items }, relics: [...s.relics], vitamins,
    ...(Object.keys(fusionStars).length ? { fusionStars } : {}),
    ...(Object.keys(moveLevels).length ? { moveLevels } : {}),
    ...(ctx.blessings?.length ? { blessings: ctx.blessings } : {}),
  }
}

type Draft = Pick<State, 'moves' | 'levels' | 'unions' | 'items' | 'copies' | 'relics' | 'doses' | 'stars'>

/** Unioni nuove: ogni fusione riparte da ★1 e le sue due mosse vanno al livello massimo (Macchina di Bill). */
const withUnions = <T extends Draft>(d: T, unions: [string, string][]): T => {
  const fused = new Set(unions.flat())
  return { ...d, unions, stars: unions.map(() => 1), levels: d.moves.map((k, i) => (fused.has(k) ? MOVE_LEVEL : d.levels[i]!)) }
}

function keyOf(d: Draft): string {
  const items = Object.keys(d.items).sort().map(k => `${k}*${d.items[k]}`).join(',')
  return `${d.moves.join(',')}|${d.levels.join(',')}|${d.unions.map(u => `${u[0]}+${u[1]}`).join(',')}|${items}|${d.relics.join(',')}|${d.doses.join(',')}|${d.stars.join(',')}`
}

function finish(ctx: Ctx, d: Draft, key: string): State {
  // chi passa key = '' non tiene lo stato: la chiave serve comunque al memo
  const mk = key || keyOf(d)
  let raw = ctx.memo.get(mk)
  if (raw === undefined) { raw = scoreTotal(toBuild(ctx, d), ctx.data, ctx.objective, ctx.guide); ctx.memo.set(mk, raw) }
  const size = d.moves.length + d.levels.reduce((a, n) => a + n - 1, 0) + d.unions.length + d.copies + d.relics.length + d.doses.reduce((a, n) => a + n, 0) + d.stars.reduce((a, n) => a + n - 1, 0)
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
 * Selezione delle fasi di mosse e Unioni con le mosse della Lega: le mosse della Lega sono molte e da sole valgono
 * spesso più di quelle che danno il meglio in un'Unione (che arriva solo dopo), quindi riempirebbero il fascio. Metà
 * del fascio resta agli stati con le sole mosse del Pokémon (kit e learnset); il resto a tutti.
 */
function selectMoves(ctx: Ctx, pool: Map<string, State>, width: number, perCount: boolean): State[] {
  const pick = perCount ? selectPerCount : select
  const all = pick(pool, width)
  if (!ctx.own) return all
  const own = new Map([...pool].filter(([, st]) => st.moves.every(k => ctx.own!.has(k))))
  const out = new Map(all.map(st => [st.key, st]))
  for (const st of pick(own, Math.max(1, Math.ceil(width / 2)))) out.set(st.key, st)
  return [...out.values()].sort(cmp)
}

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

/**
 * Aggiunge la mossa `k` al livello più alto che le scelte rimaste permettono (al più MOVE_LEVEL): nelle fasi
 * delle mosse il livello è provvisorio, il completamento lo rimette in gioco (vedi complete). null se non c'è
 * nemmeno una scelta per impararla.
 */
function addMove(ctx: Ctx, d: Draft, k: string): Draft | null {
  const level = Math.min(MOVE_LEVEL, picksLeft(ctx, d) + (d.moves.length ? 0 : 1))
  if (level < 1) return null
  const moves = insertSorted(d.moves, k)
  const at = moves.indexOf(k)
  return { ...d, moves, levels: [...d.levels.slice(0, at), level, ...d.levels.slice(at)] }
}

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
  return d.unions.length <= MAX_UNIONS && picksLeft(ctx, d) >= 0 && validUnions(toBuild(ctx, { ...d, doses: [] }), ctx.data).length === d.unions.length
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
  const top = beam.slice(0, ctx.profile.rankSeeds)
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
 * Scelte di livello ancora libere: le subite di livello meno i livelli delle mosse, i ★ delle fusioni e i
 * livelli di vitamina già presi. Livelli delle mosse, ★ e vitamine competono per lo stesso budget.
 */
function picksLeft(ctx: Ctx, s: Pick<Draft, 'levels' | 'stars' | 'doses'>): number {
  return levelUps(ctx.level) - levelPicks(s.levels) - s.stars.reduce((a, n) => a + n - 1, 0) - s.doses.reduce((a, n) => a + n, 0)
}
/** Livelli di vitamina ancora disponibili per lo stato. */
const vitRoom = (ctx: Ctx, s: Draft) =>
  Math.min(picksLeft(ctx, s), ctx.vitSlots * VITAMIN_MAX_LEVEL - s.doses.reduce((a, n) => a + n, 0))

/** Aggiunge `step` livelli (o il resto del budget) alla mossa `i`, se non è in un'Unione (già al massimo). */
function addMoveLevel(ctx: Ctx, s: Draft, i: number, step = 1): Draft | null {
  const have = s.levels[i]
  if (have === undefined || s.unions.some(u => u.includes(s.moves[i]!))) return null
  const n = Math.min(step, MOVE_LEVEL - have, picksLeft(ctx, s))
  if (n < 1) return null
  return { ...s, levels: s.levels.map((x, j) => (j === i ? x + n : x)) }
}

/**
 * Riparte dalle scelte di livello: mosse fuori dalle Unioni al livello 1, fusioni a ★1, nessuna vitamina. Così
 * nel completamento ogni livello di mossa, ★ e livello di vitamina compete per guadagno marginale.
 */
function resetPicks(s: Draft): Draft {
  const fused = new Set(s.unions.flat())
  return { ...s, levels: s.moves.map(k => (fused.has(k) ? MOVE_LEVEL : 1)), stars: s.stars.map(() => 1), doses: s.doses.map(() => 0) }
}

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
function addStars(ctx: Ctx, s: Draft, i: number, step = STAR_STEP): Draft | null {
  const have = s.stars[i]
  if (have === undefined) return null
  const n = Math.min(step, FUSION_MAX_STARS - have, picksLeft(ctx, s))
  if (n < 1) return null
  return { ...s, stars: s.stars.map((x, j) => (j === i ? x + n : x)) }
}

/**
 * Aggiunge VITAMIN_STEP livelli (o il resto del budget) alla vitamina `i`: nuova solo se c'è uno slot libero,
 * mai oltre VITAMIN_MAX_LEVEL.
 */
function addVitamin(ctx: Ctx, s: Draft, i: number, step = VITAMIN_STEP): Draft | null {
  const have = s.doses[i]
  if (have === 0 && s.doses.filter(n => n > 0).length >= ctx.vitSlots) return null
  const n = Math.min(step, VITAMIN_MAX_LEVEL - have, vitRoom(ctx, s))
  if (n < 1) return null
  return { ...s, doses: s.doses.map((x, j) => (j === i ? x + n : x)) }
}

/** Fasi strumenti → Reliquie → vitamine, a partire da `seeds` (ordinati). Ritorna il fascio finale ordinato. */
function complete(ctx: Ctx, seeds: State[], width: number): State[] {
  const { data } = ctx
  let beam = seeds.slice(0, width)

  // Strumenti, per rarità decrescente: per ogni strumento, 0..k copie aggiunte.
  const items = rank(ctx, beam, data.items, (s, it) => addItem(s, it, 1), ctx.profile.itemCandidates)
    .sort((a, b) => (b.rarity - a.rarity) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  for (const it of items) ctx.itemPool.add(it.key)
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
  const relics = rank(ctx, beam, data.relics, addRelic, ctx.profile.relicCandidates)
  for (const r of relics) ctx.relicPool.add(r.key)
  for (let round = 0; round < MAX_RELICS; round++) {
    const pool = seed(beam)
    for (const p of beam) for (const r of relics) { const d = addRelic(p, r); if (d) offer(ctx, pool, d) }
    beam = select(pool, width)
  }

  // Scelte di livello: si riparte da mosse fuori dalle Unioni al livello 1, fusioni a ★1 e nessuna vitamina
  // (i livelli delle fasi delle mosse erano provvisori). Poi, sui migliori LEVEL_SEEDS stati, una scelta alla
  // volta va all'azione con il guadagno marginale più alto: +1 livello di una mossa, +1 ★ di una fusione o +1
  // livello di vitamina, finché c'è guadagno e restano scelte.
  const pool = new Map<string, State>()
  for (const p of beam) offer(ctx, pool, resetPicks(p))
  const reset = select(pool, width)
  const idx = ctx.vitamins.map((v, i) => ({ key: v.key, i }))
  const vits = rank(ctx, reset, idx, (s, c) => addVitamin(ctx, s, c.i, 1), ctx.profile.vitaminCandidates)
  const done = new Map<string, State>()
  for (const p of reset.slice(0, ctx.profile.levelSeeds)) { const st = allocate(ctx, p, vits.map(c => c.i)); done.set(st.key, st) }
  return [...done.values()].sort(cmp)
}

/** Stati del fascio a cui si assegnano le scelte di livello (vedi complete). */
export const LEVEL_SEEDS = 8

/**
 * Assegnazione golosa delle scelte di livello rimaste di `s`, per guadagno marginale PER SCELTA. Il danno di una
 * mossa cresce più che linearmente con il livello (danno × fattore di livello × ricarica), quindi per mosse e ★
 * si provano anche più livelli insieme (MOVE_BULK, fino al massimo) e vince il miglior guadagno per scelta.
 */
function allocate(ctx: Ctx, s: State, vits: number[]): State {
  let cur = s
  for (;;) {
    let best: State | null = null
    let rate = EPS
    const consider = (d: Draft | null, n: number) => {
      if (!d) return
      const st = finish(ctx, d, keyOf(d))
      const r = (st.score - cur.score) / n
      if (r > rate) { rate = r; best = st }
    }
    for (let i = 0; i < cur.levels.length; i++) {
      const room = MOVE_LEVEL - cur.levels[i]!
      for (const n of new Set([...MOVE_BULK.filter(x => x < room), room])) {
        const d = addMoveLevel(ctx, cur, i, n)
        if (d) consider(d, d.levels[i]! - cur.levels[i]!)
      }
    }
    for (let i = 0; i < cur.stars.length; i++) {
      for (const n of new Set([1, FUSION_MAX_STARS - cur.stars[i]!])) {
        const d = addStars(ctx, cur, i, n)
        if (d) consider(d, d.stars[i]! - cur.stars[i]!)
      }
    }
    for (const i of vits) consider(addVitamin(ctx, cur, i, 1), 1)
    if (!best) return cur
    cur = best
  }
}

/** Build complete rifinite alla fine (refine) e passate massime per build. */
export const REFINE_TOP = 4
export const REFINE_PASSES = 8
/** Scelte spostate per volta nella rifinitura. */
export const REFINE_MOVES = [1, 2, 4]

/**
 * Rifinitura locale: l'assegnazione golosa non vede che portare una mossa dal livello 4 all'8 può valere più
 * degli ultimi livelli di vitamina (il danno cresce più che linearmente con il livello). Qui si provano tutti
 * gli spostamenti di 1, 2 o 4 scelte da un elemento (livello di mossa, ★, vitamina) a un altro, a budget
 * invariato, e si tiene il migliore finché il punteggio sale.
 */
function refine(ctx: Ctx, s: State): State {
  type Coord = { arr: 'levels' | 'stars' | 'doses'; i: number; min: number; max: number }
  const fused = new Set(s.unions.flat())
  const coords: Coord[] = [
    ...s.moves.map((k, i): Coord => ({ arr: 'levels', i, min: 1, max: fused.has(k) ? 1 : MOVE_LEVEL })).filter(c => c.max > 1),
    ...s.stars.map((_, i): Coord => ({ arr: 'stars', i, min: 1, max: FUSION_MAX_STARS })),
    ...ctx.vitamins.map((_, i): Coord => ({ arr: 'doses', i, min: 0, max: VITAMIN_MAX_LEVEL })),
  ]
  const shift = (d: Draft, from: Coord, to: Coord, n: number): Draft | null => {
    const a = d[from.arr][from.i]!, b = d[to.arr][to.i]!
    if (a - n < from.min || b + n > to.max) return null
    const out: Draft = { ...d, levels: [...d.levels], stars: [...d.stars], doses: [...d.doses] }
    out[from.arr][from.i] = a - n
    out[to.arr][to.i] = b + n
    if (to.arr === 'doses' && b === 0 && out.doses.filter(x => x > 0).length > ctx.vitSlots) return null
    return out
  }
  let cur = s
  for (let pass = 0; pass < ctx.profile.refinePasses; pass++) {
    let best: State | null = null
    for (const from of coords) {
      if (cur[from.arr][from.i]! <= from.min) continue
      for (const to of coords) {
        if (to === from || cur[to.arr][to.i]! >= to.max) continue
        for (const n of REFINE_MOVES) {
          const d = shift(cur, from, to, n)
          if (!d) continue
          const st = finish(ctx, d, keyOf(d))
          if (st.score > (best ? best.score : cur.score + EPS)) best = st
        }
      }
    }
    // Togliere una mossa fuori dalle Unioni e ridare le sue scelte (golosamente) a livelli e vitamine.
    if (cur.moves.length > 1) {
      for (let i = 0; i < cur.moves.length; i++) {
        if (fused.has(cur.moves[i]!)) continue
        const d: Draft = { ...cur, moves: cur.moves.filter((_, j) => j !== i), levels: cur.levels.filter((_, j) => j !== i) }
        const st = allocate(ctx, finish(ctx, d, keyOf(d)), ctx.vitamins.map((_, j) => j))
        if (st.score > (best ? best.score : cur.score + EPS)) best = st
      }
    }
    // Imparare una mossa in più al livello 1 in uno slot libero, pagando la scelta con il livello che vale meno.
    if (cur.moves.length - cur.unions.length < ctx.slots) {
      let donor: Draft | null = picksLeft(ctx, cur) > 0 ? cur : null
      if (!donor) {
        let ds = -Infinity
        for (const c of coords) {
          const v = cur[c.arr][c.i]!
          if (v <= c.min) continue
          const d: Draft = { ...cur, [c.arr]: cur[c.arr].map((x, j) => (j === c.i ? x - 1 : x)) }
          const sc = finish(ctx, d, '').score
          if (sc > ds) { ds = sc; donor = d }
        }
      }
      if (donor) {
        for (const k of ctx.learnable) {
          if (donor.moves.includes(k)) continue
          const moves = insertSorted(donor.moves, k)
          const at = moves.indexOf(k)
          const d: Draft = { ...donor, moves, levels: [...donor.levels.slice(0, at), 1, ...donor.levels.slice(at)] }
          const st = finish(ctx, d, keyOf(d))
          if (st.score > (best ? best.score : cur.score + EPS)) best = st
        }
      }
    }
    if (!best) break
    cur = best
    if (cur.moves.length !== s.moves.length) return refine(ctx, cur)
  }
  return cur
}

/** Stati con chiave distinta (il primo di ciascuna), nell'ordine dato. */
function dedupe(xs: State[]): State[] {
  const seen = new Set<string>()
  return xs.filter(s => (seen.has(s.key) ? false : (seen.add(s.key), true)))
}

/** Strutture ricompletate in reseed. */
export const RESEED_TOP = 2


/**
 * Ricompletamento: nelle fasi di strumenti e Reliquie le scelte di livello sono ancora provvisorie (★1, nessuna
 * vitamina), quindi una build incompleta che muore fa sembrare migliori gli strumenti che la salvano più di quelli
 * che servono alla build completa. Qui si riparte dalle migliori build complete (insiemi di mosse diversi) con le
 * loro scelte di livello, senza strumenti né Reliquie (tranne quelli posseduti), e si rifanno le fasi.
 */
function reseed(ctx: Ctx, finals: State[], width: number, owned: string[]): State[] {
  const seen = new Set<string>()
  const seeds: State[] = []
  for (const s of finals) {
    const ms = s.moves.join(',') + '|' + s.unions.map(u => u.join('+')).join(',')
    if (seen.has(ms)) continue
    seen.add(ms)
    const d: Draft = { ...s, items: Object.fromEntries(owned.map(k => [k, 1])), copies: owned.length, relics: [] }
    seeds.push(finish(ctx, d, keyOf(d)))
    if (seeds.length >= ctx.profile.reseedTop) break
  }
  return seeds.length ? complete(ctx, seeds.sort(cmp), width) : []
}

/** Build complete con gli scambi di polish (le prime). */
export const POLISH_TOP = 2
/** Passate massime degli scambi di polish. */
export const POLISH_PASSES = 4

/**
 * Profilo della ricerca: quanto si esplora oltre al fascio. «full» (predefinito) usa le costanti qui sopra; «fast»
 * (scrematura delle classifiche, scripts/analysis/rankings.ts) pota di più i candidati, completa meno stati e
 * salta ricompletamento, scambi e le ricerche guida in più: molto più rapido, risultati un po' peggiori.
 */
export interface SearchProfile {
  itemCandidates: number; relicCandidates: number; vitaminCandidates: number; rankSeeds: number; levelSeeds: number
  extraMoveSets: number; refineTop: number; refinePasses: number; reseedTop: number; polishTop: number; polishPasses: number
  /** KO e Speedrun: anche le ricerche guida (KO_SEARCH_KILLS e KO_SEARCH_SURVIVE). */
  guides: boolean
}
export const FULL_PROFILE: SearchProfile = {
  itemCandidates: ITEM_CANDIDATES, relicCandidates: RELIC_CANDIDATES, vitaminCandidates: VITAMIN_CANDIDATES, rankSeeds: RANK_SEEDS,
  levelSeeds: LEVEL_SEEDS, extraMoveSets: EXTRA_MOVE_SETS, refineTop: REFINE_TOP, refinePasses: REFINE_PASSES, reseedTop: RESEED_TOP,
  polishTop: POLISH_TOP, polishPasses: POLISH_PASSES, guides: true,
}
export const FAST_PROFILE: SearchProfile = {
  itemCandidates: 10, relicCandidates: 6, vitaminCandidates: 4, rankSeeds: 2, levelSeeds: 2, extraMoveSets: 1,
  refineTop: 1, refinePasses: 2, reseedTop: 0, polishTop: 0, polishPasses: 0, guides: false,
}
/** Fascio della scrematura (profilo «fast»). */
export const FAST_BEAM_WIDTH = 30

/**
 * Scambi locali su una build completa (scelte di livello fisse): una copia di uno strumento al posto di un'altra
 * (o in uno slot libero), una Reliquia al posto di un'altra, tra i candidati passati dalla potatura; si tiene lo
 * scambio migliore finché il punteggio sale. Gli strumenti posseduti restano con almeno una copia.
 */
function polish(ctx: Ctx, s: State, owned: string[]): State {
  const items = [...ctx.itemPool].map(k => ctx.data.items.find(i => i.key === k)!).filter(Boolean)
  const relics = [...ctx.relicPool]
  const keep = new Set(owned)
  let cur = s
  for (let pass = 0; pass < ctx.profile.polishPasses; pass++) {
    let best: State | null = null
    const tryD = (d: Draft) => { const st = finish(ctx, d, keyOf(d)); if (st.score > (best ? best.score : cur.score + EPS)) best = st }
    const outs: (string | null)[] = [...Object.keys(cur.items).filter(k => cur.items[k]! > (keep.has(k) ? 1 : 0)), ...(cur.copies < MAX_ITEM_COPIES ? [null] : [])]
    for (const out of outs) {
      const base: Draft = out ? { ...cur, items: dropCopy(cur.items, out), copies: cur.copies - 1 } : cur
      for (const it of items) {
        if (it.key === out) continue
        const d = addItem(base as State, it, 1)
        if (d) tryD(d)
      }
    }
    for (const out of cur.relics) {
      for (const r of relics) {
        if (cur.relics.includes(r)) continue
        tryD({ ...cur, relics: cur.relics.filter(x => x !== out).concat(r).sort() })
      }
    }
    if (cur.relics.length < MAX_RELICS) for (const r of relics) if (!cur.relics.includes(r)) tryD({ ...cur, relics: insertSorted(cur.relics, r) })
    if (!best) break
    cur = best
  }
  return cur
}

const dropCopy = (items: Record<string, number>, k: string): Record<string, number> => {
  const { [k]: n = 0, ...rest } = items
  return n > 1 ? { ...rest, [k]: n - 1 } : rest
}

/** Blocchi di livelli di mossa provati insieme in allocate (più il resto fino al massimo). */
export const MOVE_BULK = [1, 2, 4]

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

  for (const k of build.moves) {
    const lv = moveLevelOf(build, k)
    raw.push({ kind: 'move', key: k, d: delta.get(k) ?? 0, why: `Nv. ${lv} (${lv} ${lv === 1 ? 'scelta' : 'scelte'} di livello) · ${gain(k)}` })
  }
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
  const slots = (req.fourthSlot || req.labMax) ? MOVE_SLOTS_WITH_LAB : MOVE_SLOTS
  let r = optimizeAt(data, req)
  if (req.objective === 'speed') { const sp = optimizeSpeed(data, req, slots, r); if (sp) return sp }
  // KO e Sopravvivenza: la ricerca ordina con la build finale da subito; tra le migliori vince la partita a fasi
  let ph = phasedPick(data, req, slots, r)
  r = ph.r
  // livello raggiunto con la build: a fine zona 3 col percorso delle fasi (KO), alla morte nella modalità senza fine (Sopravvivenza)
  const reachedOf = (x: SearchResult, p: Phased) =>
    req.objective === 'survival' ? endlessProbe(x.build, data)?.level ?? null : p.reached
  let reached = reachedOf(r, ph)
  const fromRun = !!req.levelFromRun && req.objective !== 'speed' && reached !== null
  if (fromRun) {
    // Punto fisso del livello (KO e Sopravvivenza): la build al livello L deve arrivare al livello L nella sua
    // partita. Si ricerca al livello raggiunto (al più levelPasses volte): una build più forte fa più KO, quindi
    // il livello raggiunto resta di solito ≥ quello usato; sotto, si ricerca al livello più basso.
    // Se il livello raggiunto è più alto ma la build non usa già tutte le scelte di livello, altri livelli non
    // cambierebbero le scelte: ci si ferma (il livello usato resta raggiungibile).
    for (let pass = 0; pass < (req.levelPasses ?? LEVEL_PASSES) && reached !== null && reached !== r.build.level; pass++) {
      if (pass > 0 && reached > r.build.level && buildPicks(r.build) < levelUps(r.build.level)) break
      // la ricerca dopo parte dalle benedizioni della build di questa (il loro numero e il livello vanno insieme)
      ph = phasedPick(data, req, slots, optimizeAt(data, { ...req, level: reached }, r.build.blessings))
      r = ph.r
      reached = reachedOf(r, ph)
    }
  }
  // elementi della mappa (Ditto, Gengar, maledizioni, fossile) per la build finale; poi fasi e partita di nuovo
  const m = withMapChoices(data, req, slots, r, ph)
  r = m.r; ph = m.ph
  const { candidates: _c, ...out } = r
  return {
    ...out, score: withMapNotes(withBlessingNotes(out.score, out.blessings), m.advice), phases: withPhaseBlessings(data, ph.phases, out.blessings),
    levelBasis: { requested: req.level, used: r.build.level, reached, fromRun }, mapAdvice: m.advice,
  }
}

/** Sorgente delle note «non valutato» degli elementi della mappa. */
export const MAP_NOTES_SOURCE = 'mappa'
function withMapNotes(score: ScoreBreakdown, advice: MapAdvice | null): ScoreBreakdown {
  if (!advice) return score
  const have = new Set(score.unmodeled.map(u => `${u.source}\u0000${u.reason}`))
  const add = advice.unmodeled.filter(reason => !have.has(`${MAP_NOTES_SOURCE}\u0000${reason}`)).map(reason => ({ source: MAP_NOTES_SOURCE, reason }))
  return add.length ? { ...score, unmodeled: [...score.unmodeled, ...add] } : score
}

/**
 * KO e Sopravvivenza: elementi della mappa scelti per la build vincitrice (punteggio della build finale; senza fine al
 * tempo sopravvissuto), poi fasi e partita a fasi con gli elementi. Si tengono se la partita a fasi non peggiora.
 */
function withMapChoices(data: GameData, req: OptimizeRequest, slots: number, r: SearchResult, ph: Phased): { r: SearchResult; ph: Phased; advice: MapAdvice | null } {
  if (!r.build.map || !data.director) return { r, ph, advice: null }
  // build delle fasi senza elementi della mappa: ogni elemento si valuta nella partita a fasi, fase per fase
  const base = planPhases(data, r.build, req.objective, slots, MAX_ITEM_COPIES, phaseOpts(data, req, slots))
  const phaseBuilds = base.builds.length === 3 ? base.builds.slice(0, 2) : undefined
  const phasedScore = (b: Build) => {
    const run = phaseBuilds ? phasedRun(b, phaseBuilds.map((pb, i) => ({ ...pb, ...mapPicksUpTo(b, i + 1) })), data, req.objective) : null
    return run ? run.total : scoreTotal(b, data, req.objective)
  }
  const ctx: MapCtx = {
    score: phasedScore,
    ...(phaseBuilds ? { phaseBuilds } : {}),
    levelOf: b => (req.objective === 'survival' ? endlessProbe(b, data)?.level : economyOf(b, data, req.objective)?.level) ?? null,
  }
  if (req.objective === 'survival') {
    const pr = endlessProbe(r.build, data)
    if (pr) { ctx.endlessSec = pr.survivedSec; ctx.endlessPhaseSecs = data.director.stageSeconds }
  }
  const ch = chooseMapPicks(r.build, data, req.objective, ctx)
  const none = mapAdviceOf([], req.objective === 'survival', ch.counts)
  if (!ch.picks.length) return { r, ph, advice: ch.advice }
  const b = withMapPicks(r.build, ch.picks)
  const p = planPhases(data, b, req.objective, slots, MAX_ITEM_COPIES, phaseOpts(data, req, slots))
  const run = p.builds.length === 3 ? phasedRun(b, p.builds.slice(0, 2), data, req.objective) : null
  if (!run || run.total < r.score.total - EPS) return { r, ph, advice: none }
  const score = withPhasedRun(evaluate(b, data, req.objective), run)
  return { r: { ...r, build: b, score }, ph: { r, phases: p.phases, reached: p.reached }, advice: ch.advice }
}

/** Sorgente delle note «non valutato» delle benedizioni. */
export const BLESSINGS_SOURCE = 'benedizioni'
/** Punteggio con le note «non valutato» delle benedizioni (fonti non modellate, ondate degli altari, campo medio). */
function withBlessingNotes(score: ScoreBreakdown, advice: BlessingAdvice | null): ScoreBreakdown {
  if (!advice) return score
  const have = new Set(score.unmodeled.map(u => `${u.source}\u0000${u.reason}`))
  const add = advice.unmodeled.filter(reason => !have.has(`${BLESSINGS_SOURCE}\u0000${reason}`)).map(reason => ({ source: BLESSINGS_SOURCE, reason }))
  return add.length ? { ...score, unmodeled: [...score.unmodeled, ...add] } : score
}

/** Fasi con le benedizioni del loro tratto (zona 1, 2, 3; senza fine: i tratti delle fasi). */
function withPhaseBlessings(data: GameData, phases: BuildPhase[], advice: BlessingAdvice | null): BuildPhase[] {
  if (!advice) return phases
  return phases.map((p, i) => {
    const a = advice.phases[i]
    // nelle fasi prima della finale solo le chiavi che le mosse della fase possono usare
    const keys = p.key === 'fine' ? a?.keys : a && phaseBlessingKeys(data, p, a.keys)
    return a ? { ...p, blessings: { keys: keys!, count: a.count, ...(a.porygon ? { porygon: a.porygon } : {}) } } : p
  })
}

/** Scelta del motore: tolleranza del punto fisso del tempo della Sopravvivenza con le benedizioni (s) e passate. */
export const BLESSING_FIXPOINT_SECS = 10
export const BLESSING_FIXPOINT_PASSES = 3

/**
 * Benedizioni della build `b` per KO e Sopravvivenza (lo Speedrun le decide col piano): KO con il livello medio di
 * ogni zona della stima dell'economia; Sopravvivenza al tempo sopravvissuto, punto fisso (le benedizioni allungano la
 * partita, la partita più lunga ne dà di più). null senza mappa o simulazione.
 */
export function blessingsFor(data: GameData, b: Build, objective: Objective): BlessingChoice | null {
  if (!b.map || objective === 'speed' || !data.director) return null
  const bare: Build = { ...b }
  delete bare.blessings
  if (objective === 'damage') {
    const z = economyOf(b, data, 'damage')?.zones
    if (!z) return null
    // livelli delle zone dalla partita con la build che cresce (basso dell'intervallo, come le fasi); senza, la stima della build finale
    const g = growthRun(data, bare, MOVE_SLOTS_WITH_LAB, MAX_ITEM_COPIES, data.director.stageSeconds, 'damage')
    const zl = g ? g.legs.map(l => (l.xp !== undefined ? levelFromXp(l.xp * KO_LOW_SHARE) : l.level)) : z.map(x => x.level)
    const at = (i: number) => zl[Math.min(i, zl.length - 1)] ?? b.level
    const levels = [0, 1, 2].map(i => Math.round(((i ? at(i - 1) : 1) + at(i)) / 2))
    // velocità di ogni zona con la build che hai lì (giro della mappa per altari, Snorlax e Dojo)
    const speeds = g?.legs.map(l => buildStats(l.build, data, 'damage')?.moveSpeed ?? 1)
    return chooseBlessings(bare, data, 'damage', { levels, ...(speeds ? { moveSpeeds: speeds } : {}) })
  }
  const secs = data.director.stageSeconds
  let probe = endlessProbe(b, data)
  if (!probe) return null
  let T = probe.survivedSec
  let ch: BlessingChoice | null = null
  for (let pass = 0; pass < BLESSING_FIXPOINT_PASSES; pass++) {
    // livello a metà di ogni tratto: in proporzione al tempo (scelta del motore; la rarità si satura presto)
    const L = probe.level
    const mid = [Math.min(T, secs) / 2, (Math.min(T, secs) + Math.min(T, 2 * secs)) / 2, (Math.min(T, 2 * secs) + T) / 2]
    const levels = mid.map(t => Math.max(1, Math.round(L * (T > 0 ? t / T : 1))))
    ch = chooseBlessings(bare, data, 'survival', { levels, endlessSec: T, endlessPhaseSecs: secs }, ch ? { rankings: ch.rankings } : {})
    const next = endlessProbe(withBlessings(bare, ch.zones), data)
    if (!next || Math.abs(next.survivedSec - T) < BLESSING_FIXPOINT_SECS) break
    probe = next; T = next.survivedSec
  }
  return ch
}

/**
 * Opzioni delle fasi: mosse offerte (Lega) e la partita con la build che cresce (growthRun), restando in ogni zona
 * fino allo sciame finale (stageSeconds) come nei KO.
 */
export function phaseOpts(data: GameData, req: OptimizeRequest, slots: number): PhaseOpts {
  return { ...leagueOpts(req), ...(data.director ? { growth: (b: Build) => growthRun(data, b, slots, MAX_ITEM_COPIES, data.director!.stageSeconds, req.objective) } : {}) }
}

/** Fasi della build scelta, col risultato aggiornato. */
interface Phased { r: SearchResult; phases: BuildPhase[]; reached: number | null }

/**
 * KO e Sopravvivenza: la partita si gioca con le build delle fasi (Inizio in zona 1, Metà in zona 2, Fine dopo;
 * vedi phasedRun), non con la build finale da subito. La ricerca ordina con la build finale (molto più veloce);
 * qui le migliori build della ricerca (la prima, le candidate e le alternative) si valutano a fasi e vince la
 * partita a fasi migliore. Senza fasi (mappa assente) resta il punteggio della ricerca.
 */
function phasedPick(data: GameData, req: OptimizeRequest, slots: number, r: SearchResult): Phased {
  // profilo rapido (vaglio delle classifiche): solo la build migliore della ricerca
  // le prime candidate (alternate tra le due ricerche) e le alternative
  const all = req.profile === 'fast' ? [r.build] : dedupeBuilds([r.build, ...r.candidates.slice(0, PHASED_CANDIDATES), ...r.alternatives.map(a => a.build)])
  // con più candidate l'ordine si fa con le fasi senza Hypno (la parte più cara delle fasi); la vincitrice si rifà con Hypno
  const quick = all.length > 1
  const plan = (b: Build, hypno: boolean) => {
    const ph = planPhases(data, b, req.objective, slots, MAX_ITEM_COPIES, { ...phaseOpts(data, req, slots), hypno })
    // Sopravvivenza: le fasi seguono il ritmo della partita dei KO; se quella partita si ferma prima della zona 3
    // (un guardiano che la build dell'endless non batte) le fasi non dicono nulla dell'endless: build finale da subito
    const valid = ph.builds.length === 3 && (req.objective !== 'survival' || ph.phases.slice(0, 2).every(p => p.survives))
    const run = valid ? phasedRun(b, ph.builds.slice(0, 2), data, req.objective) : null
    return { b, ph, run }
  }
  const withHypno = (x: ReturnType<typeof plan>) => { if (!quick) return x; const y = plan(x.b, true); return y.run || !x.run ? y : x }
  const scored = all.map(b => plan(b, !quick))
  if (!scored[0]!.run) { const ph = withHypno(scored[0]!).ph; return { r, phases: ph.phases, reached: ph.reached } }
  const total = (x: typeof scored[number]) => x.run ? x.run.total : -Infinity
  const ranked = scored.filter(x => x.run).sort((a, b) => total(b) - total(a))
  let win = withHypno(ranked[0]!)
  let advice = r.blessings
  if (win.b !== r.build) {
    // le benedizioni scelte per la build vincitrice (le candidate hanno quelle della ricerca)
    const ch = blessingsFor(data, win.b, req.objective)
    if (ch) {
      const b = withBlessings(win.b, ch.zones)
      const x = plan(b, true)
      if (x.run) { win = x; advice = ch.advice }
    }
  }
  const score = withPhasedRun(win.b === r.build ? r.score : evaluate(win.b, data, req.objective), win.run!)
  // alternative: le migliori con insiemi di mosse diversi (dal vincitore e tra loro)
  const seen = new Set([win.b.moves.join(',')])
  const alternatives: OptimizeResult['alternatives'] = []
  for (const x of ranked.slice(1)) {
    if (alternatives.length === 2) break
    const ms = x.b.moves.join(',')
    if (seen.has(ms)) continue
    seen.add(ms)
    const prev = r.alternatives.find(a => a.build === x.b)
    alternatives.push({ build: x.b, score: withPhasedRun(prev ? prev.score : evaluate(x.b, data, req.objective), x.run!) })
  }
  const steps = win.b === r.build ? r.steps : planSteps(data, win.b, score, req.objective, new Set(req.ownedItems ?? []))
  return { r: { ...r, build: win.b, score, alternatives, steps, blessings: advice }, phases: win.ph.phases, reached: win.ph.reached }
}

/**
 * Speedrun col farm (speedplan.ts): la ricerca trova la build finale a un livello (punteggio delle lotte con la
 * build completa), il piano sceglie quanto restare in ogni zona. Con levelFromRun la build finale è quella che il
 * piano dà all'ingresso del santuario, al suo livello, e si ricerca a quel livello (al più levelPasses volte): vince
 * la corsa più rapida. Senza, la corsa deve avere tutta la build al livello dato all'ingresso del santuario. null
 * senza piano (mappa, guardiani o lotte assenti, o nessuna corsa vinta): Speedrun delle sole lotte.
 */
function optimizeSpeed(data: GameData, req: OptimizeRequest, slots: number, first: SearchResult): OptimizeResult | null {
  const free = !!req.levelFromRun
  if (!speedPlanData(data, first.build)) return null
  const planOf = (b: Build) => speedPlan(data, b, slots, MAX_ITEM_COPIES, !free)
  // le migliori build della ricerca (ordinate con le sole lotte) col tempo del piano: vince la corsa più rapida
  const planAll = (r: SearchResult) => dedupeBuilds([r.build, ...r.candidates, ...r.alternatives.map(a => a.build)])
    .flatMap(b => { const p = planOf(b); return p ? [p] : [] })
  let r = first
  let plans = planAll(r)
  // nessuna corsa vinta tra le migliori della ricerca completa (ordinate con la build completa da subito, che regge
  // le lotte meglio della build che cresce lungo la corsa): si provano anche quelle del profilo rapido
  if (!plans.length && req.profile !== 'fast') {
    const quick = optimizeAt(data, { ...req, profile: 'fast' })
    const qp = planAll(quick)
    if (qp.length) { r = quick; plans = qp }
  }
  let best = { r, plans }
  const top = (ps: SpeedPlan[]) => ps.reduce((a, p) => Math.min(a, p.totalSec), Infinity)
  const tried = new Set([r.build.level])
  if (free) {
    for (let pass = 0; pass < (req.levelPasses ?? LEVEL_PASSES) && plans.length; pass++) {
      const level = plans.reduce((a, p) => (p.totalSec < a.totalSec ? p : a)).level
      if (tried.has(level)) break
      tried.add(level)
      r = optimizeAt(data, { ...req, level })
      plans = planAll(r)
      if (top(plans) < top(best.plans)) best = { r, plans }
    }
  }
  const { candidates: _c, ...base } = best.r
  if (!best.plans.length) {
    // nessuna corsa col farm arriva alla vittoria: la build delle lotte, sotto ogni corsa vinta
    const score: ScoreBreakdown = {
      ...base.score, total: base.score.total - DEATH_PENALTY, completed: false,
      unmodeled: [...base.score.unmodeled, { source: PRESSURE_SOURCE, reason: SPEED_PLAN_FAILED }],
    }
    const { runSec: _r, ...noRun } = score
    return { ...base, score: noRun, phases: [], levelBasis: { requested: req.level, used: base.build.level, reached: null, fromRun: free }, blessings: null, mapAdvice: null }
  }
  const planned = best.plans
    .map(p => ({ p, score: withSpeedPlan(evaluate(p.final, data, req.objective), p) }))
    .sort((a, b) => b.score.total - a.score.total)
  let win = planned[0]!
  // benedizioni: il piano prende solo le fonti che valgono il loro tempo (speedBlessings)
  let advice: BlessingAdvice = emptyAdvice(CLASSIC_BLESSING_ELEMENTS)
  const sb = speedBlessings(data, win.p.final, slots, MAX_ITEM_COPIES, !free, win.p)
  let cost: BlessingCost[] | undefined
  if (sb) {
    const score = withSpeedPlan(evaluate(sb.plan.final, data, req.objective), sb.plan)
    if (score.total > win.score.total) { win = { p: sb.plan, score }; advice = sb.choice.advice; cost = sb.cost }
  }
  // elementi della mappa: col tempo della corsa ai tempi di farm del piano (le chiavi del Domo con le lotte)
  const farm = win.p.legs.map(l => l.wakeSec)
  const runOf = (b: Build) => speedRunAt(data, b, farm, slots, MAX_ITEM_COPIES, !free, cost)
  const ch = chooseMapPicks(win.p.final, data, req.objective, { score: b => { const run = runOf(b); return run ? -run.totalSec : -Infinity }, rank: b => scoreTotal(b, data, 'speed') })
  let mapAdvice: MapAdvice = mapAdviceOf([], false, ch.counts)
  if (ch.picks.length) {
    const b = withMapPicks(win.p.final, ch.picks)
    const best = [runOf(b), speedPlan(data, b, slots, MAX_ITEM_COPIES, !free, cost)].filter((x): x is SpeedPlan => !!x).sort((x, y) => x.totalSec - y.totalSec)[0]
    if (best && best.totalSec < win.p.totalSec - 1e-6) {
      win = { p: best, score: withSpeedPlan(evaluate(best.final, data, req.objective), best) }
      mapAdvice = ch.advice
    }
  }
  const build = win.p.final
  // alternative: le migliori con insiemi di mosse diversi (dal vincitore e tra loro)
  const seen = new Set([build.moves.join(',')])
  const alternatives: OptimizeResult['alternatives'] = []
  for (const x of planned.slice(1)) {
    if (alternatives.length === 2) break
    const ms = x.p.final.moves.join(',')
    if (seen.has(ms)) continue
    seen.add(ms)
    alternatives.push({ build: x.p.final, score: x.score })
  }
  return {
    ...base, build, score: withMapNotes(withBlessingNotes(win.score, advice), mapAdvice), alternatives,
    steps: planSteps(data, build, win.score, req.objective, new Set(req.ownedItems ?? [])),
    phases: withPhaseBlessings(data, speedPhases(data, win.p), advice),
    levelBasis: { requested: req.level, used: build.level, reached: win.p.level, fromRun: free },
    blessings: advice, mapAdvice,
  }
}

/** Build complete candidate del piano dello Speedrun (le prime). */
export const SPEED_CANDIDATES = 6
/**
 * Candidate provate a fasi (KO e Sopravvivenza), oltre alla build e alle alternative della ricerca: le prime delle
 * due ricerche (Lega e sole mosse proprie, alternate, vedi optimizeAt), quante prima della Lega. Lo Speedrun prova
 * tutte le candidate (il piano decide molto).
 */
export const PHASED_CANDIDATES = SPEED_CANDIDATES + 1
const dedupeBuilds = (bs: Build[]): Build[] => {
  const seen = new Set<string>()
  return bs.filter(b => { const k = JSON.stringify(b); if (seen.has(k)) return false; seen.add(k); return true })
}

/** Elementi alternati di due elenchi (a0, b0, a1, b1, …), poi il resto del più lungo. */
const interleave = <T>(a: readonly T[], b: readonly T[]): T[] => {
  const out: T[] = []
  for (let i = 0; i < Math.max(a.length, b.length); i++) { if (i < a.length) out.push(a[i]!); if (i < b.length) out.push(b[i]!) }
  return out
}

/** Opzioni delle mosse offerte (Lega) della richiesta. */
export const leagueOpts = (req: Pick<OptimizeRequest, 'fullLeague'>): LearnOpts => ({ fullLeague: req.fullLeague !== false })

/**
 * Mosse della Lega provate nella ricerca (le migliori da sole, come ITEM_CANDIDATES per gli strumenti): con la Lega
 * completa un Pokémon ne ha spesso più di 40, e ognuna moltiplica gli stati delle fasi delle mosse.
 */
export const LEAGUE_CANDIDATES = 12

/** Ricerche in più col livello raggiunto (punto fisso dei KO, vedi optimize). */
export const LEVEL_PASSES = 3

/** Risultato di una ricerca: con le migliori build complete distinte (candidati del piano dello Speedrun). */
type SearchResult = Omit<OptimizeResult, 'phases' | 'levelBasis' | 'mapAdvice'> & { candidates: Build[] }

/** Larghezza del fascio della richiesta. */
const beamOf = (req: Pick<OptimizeRequest, 'beamWidth' | 'profile'>): number =>
  Number.isFinite(req.beamWidth) ? Math.max(1, Math.floor(req.beamWidth!)) : req.profile === 'fast' ? FAST_BEAM_WIDTH : DEFAULT_BEAM_WIDTH

/**
 * Ricerca con la Lega con `leagueSearch: 'fast'` (scelta del motore, Round 14): fascio della richiesta diviso per
 * LEAGUE_BEAM_DIVISOR; in KO e Sopravvivenza anche col profilo rapido (meno candidati, nessun ricompletamento né
 * scambi). Sul banco (Feraligatr, Machamp, Alakazam, Slowbro nella foresta) Feraligatr resta uguale in KO e
 * Sopravvivenza, ma Alakazam e Slowbro perdono in KO le build della Lega (fino a −0,55 di punteggio). Predefinita
 * 'full': la richiesta così com'è.
 */
export const LEAGUE_BEAM_DIVISOR = 4
const leagueReq = (req: OptimizeRequest): OptimizeRequest => (req.leagueSearch !== 'fast' ? req : {
  ...req, beamWidth: Math.max(1, Math.ceil(beamOf(req) / LEAGUE_BEAM_DIVISOR)), ...(req.objective === 'speed' ? {} : { profile: 'fast' as const }),
})

/** Ottimizzazione a un livello dato; `seed`: benedizioni da cui parte la ricerca (quelle della ricerca prima). */
function optimizeAt(data: GameData, req: OptimizeRequest, seed?: BlessingZone[]): SearchResult {
  // con la Lega le mosse sono molte di più e la ricerca golosa può perdere le Unioni del Pokémon (che valgono solo
  // in coppia): si cerca anche con le sole mosse del Pokémon e vince il punteggio; l'altra build resta candidata
  let own = false
  let first: SearchResult
  // richiesta delle ricerche guida: quella della ricerca vincente (con leagueSearch 'fast' la Lega è ridotta)
  let guideReq = req
  if (req.fullLeague !== false && hasLeague(data, req)) {
    first = search(data, leagueReq(req), KO_DEATH, seed)
    const alt = search(data, req, KO_DEATH, seed, true)
    const better = alt.score.total > first.score.total
    const [win, lose] = better ? [alt, first] : [first, alt]
    // candidate alternate tra le due ricerche (le prime di ognuna vanno alle fasi, vedi PHASED_CANDIDATES)
    first = { ...win, candidates: dedupeBuilds(interleave(win.candidates, [lose.build, ...lose.candidates])).slice(0, 2 * SPEED_CANDIDATES) }
    own = better
    if (!better) guideReq = leagueReq(req)
  } else first = search(data, req, KO_DEATH, seed)
  if (req.objective === 'survival' || first.score.completed === undefined || req.profile === 'fast') return first
  // KO e Speedrun: il personaggio deve sopravvivere, ma le fasi golose vedono soprattutto build incomplete che
  // muoiono (lo scudo di una Reliquia e i ★ arrivano per ultimi), e col punteggio vero la ricerca le ordina male
  // (per lo Speedrun sceglieva strumenti che salvano una build a metà invece di quelli della build completa). Si
  // cerca anche senza penalità per la morte e, se si muore ancora, pesando di più quanto si resiste; vince il
  // punteggio vero.
  const runs = [first, search(data, guideReq, KO_SEARCH_KILLS, seed, own)]
  if (runs.every(r => r.score.completed === false)) runs.push(search(data, guideReq, KO_SEARCH_SURVIVE, seed, own))
  return runs.reduce((a, b) => (b.score.total > a.score.total ? b : a))
}

export { KO_SEARCH_KILLS, KO_SEARCH_SURVIVE }

/** La richiesta offre mosse della Lega a questo Pokémon (al livello della richiesta). */
function hasLeague(data: GameData, req: OptimizeRequest): boolean {
  const mon = data.mons.find(m => m.key === req.monKey)
  if (!mon) return false
  const league = leagueOnly(data, mon, leagueOpts(req))
  return learnableAt(data, mon, req.level, leagueOpts(req)).some(k => league.has(k))
}

/** `ownOnly`: solo le mosse del Pokémon (kit e learnset), senza quelle della Lega. */
function search(data: GameData, req: OptimizeRequest, guide: DeathGuide, blessSeed?: BlessingZone[], ownOnly = false): SearchResult {
  const mon = data.mons.find(m => m.key === req.monKey)
  if (!mon) throw new Error(`Pokémon sconosciuto: "${req.monKey}"`)
  const width = beamOf(req)
  // mosse che il gioco offre fino al livello della build (kit per posizione, learnset per livello, Lega)
  const league = leagueOnly(data, mon, leagueOpts(req))
  let learnable = learnableAt(data, mon, req.level, leagueOpts(req)).filter(k => !ownOnly || !league.has(k))
  const own = learnable.some(k => league.has(k)) ? new Set(learnable.filter(k => !league.has(k))) : undefined
  const slots = Math.min(req.fourthSlot || req.labMax ? MOVE_SLOTS_WITH_LAB : MOVE_SLOTS, learnable.length)
  const ctx: Ctx = {
    data, objective: req.objective, monKey: mon.key, level: req.level, map: req.map, labMax: req.labMax, excluded: new Map(),
    itemPool: new Set(), relicPool: new Set(), profile: req.profile === 'fast' ? FAST_PROFILE : FULL_PROFILE, memo: new Map(),
    // la modalità senza fine del gioco è sempre a difficoltà Normale: la Sopravvivenza non porta un livello
    difficulty: req.objective === 'survival' ? undefined : req.difficulty,
    vitamins: vitaminChoices(data), vitSlots: vitaminSlots(data, req.labMax), slots, learnable, guide, ...(own ? { own } : {}),
    // benedizioni (KO e Sopravvivenza; lo Speedrun le decide col piano): dalla ricerca prima, poi scelte sotto
    ...(req.objective !== 'speed' && req.map && blessSeed?.length ? { blessings: blessSeed } : {}),
  }

  const itemKeys = new Set(data.items.map(i => i.key))
  const owned = [...new Set(req.ownedItems ?? [])].sort()
  for (const k of owned) if (!itemKeys.has(k)) throw new Error(`Strumento sconosciuto: "${k}"`)
  if (owned.length > MAX_ITEM_COPIES) throw new Error(`Puoi avere al massimo ${MAX_ITEM_COPIES} copie di strumenti: ne hai indicati ${owned.length}`)


  // Gli strumenti posseduti sono nella build fin dall'inizio: influenzano anche la scelta delle mosse.
  const rootDraft: Draft = {
    moves: [], levels: [], unions: [], items: Object.fromEntries(owned.map(k => [k, 1])), copies: owned.length, relics: [], doses: ctx.vitamins.map(() => 0), stars: [],
  }
  let beam = [finish(ctx, rootDraft, keyOf(rootDraft))]
  // mosse della Lega potate come gli strumenti: restano le LEAGUE_CANDIDATES migliori da sole (le mosse del Pokémon tutte)
  const leagueHere = learnable.filter(k => league.has(k))
  if (leagueHere.length > LEAGUE_CANDIDATES) {
    const ranked = leagueHere.map(k => { const d = addMove(ctx, beam[0]!, k); return { k, v: d ? finish(ctx, d, keyOf(d)).score : -Infinity } })
      .sort((a, b) => b.v - a.v || (a.k < b.k ? -1 : 1))
    const keep = new Set(ranked.slice(0, LEAGUE_CANDIDATES).map(x => x.k))
    learnable = learnable.filter(k => !league.has(k) || keep.has(k))
    ctx.learnable = learnable
  }

  // Fase 1: mosse (tutti gli slot che le scelte di livello permettono, almeno una: quella iniziale). Si tengono
  // gli stati di ogni numero di mosse (selectPerCount): meno mosse lasciano scelte di livello per vitamine e ★.
  // Ogni mossa costa almeno una scelta (la prima è gratis): fino a levelUps + 1 mosse, al più gli slot.
  const firstMoves = Math.max(1, Math.min(slots, levelUps(req.level) + 1))
  const keepFrom = 1
  const perCount = Math.max(1, Math.ceil(width / 2))
  for (let i = 0; i < firstMoves; i++) {
    const pool = i >= keepFrom ? seed(beam) : new Map<string, State>()
    for (const p of beam) for (const k of learnable) if (!p.moves.includes(k)) { const d = addMove(ctx, p, k); if (d) offer(ctx, pool, d) }
    beam = i >= keepFrom ? selectMoves(ctx, pool, perCount, true) : selectMoves(ctx, pool, width, false)
  }

  // Fase 2: Unioni (anche nessuna). Ogni Unione è una fusione che occupa UN solo slot: le due mosse
  // d'origine spariscono e lo slot liberato può accogliere un'altra mossa (fase 3), che a sua volta può
  // finire in un'Unione (fase 4). Limiti: le scelte di livello (le mosse delle Unioni al livello massimo) e MAX_UNIONS.
  {
    const pool = seed(beam)
    for (const p of beam) for (const unions of matchings(p.moves)) {
      const d = withUnions(p, unions)
      if (unionsOk(ctx, d)) { offer(ctx, pool, d); offer(ctx, pool, maxStars(ctx, d)) }
    }
    beam = selectMoves(ctx, pool, perCount, true)
  }
  for (let round = 0; round < EXTRA_MOVE_ROUNDS; round++) {
    // Fase 3: una mossa in più in uno slot liberato (tenere il genitore = fermarsi).
    let pool = seed(beam)
    for (const p of beam) {
      if (p.moves.length - p.unions.length >= slots) continue
      for (const k of learnable) if (!p.moves.includes(k)) { const d = addMove(ctx, p, k); if (d) offer(ctx, pool, d) }
    }
    beam = selectMoves(ctx, pool, perCount, true)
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
    beam = selectMoves(ctx, pool, perCount, true)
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
      if (groups.size >= ctx.profile.extraMoveSets) continue
      groups.set(ms, [])
    }
    groups.get(ms)!.push(s)
  }
  const altWidth = Math.max(1, Math.ceil(width / ALT_WIDTH_DIVISOR))
  let first = [...final, ...[...groups.values()].flatMap(g => complete(ctx, g, altWidth))].sort(cmp)
  // Benedizioni (KO e Sopravvivenza): scelte per la migliore build completa; da qui (ricompletamento, scambi e
  // rifinitura) tutte le build le hanno, quindi strumenti e livelli si adattano. Si rivalutano le build complete.
  const blessed = (b: Build) => (req.objective !== 'speed' && req.map ? blessingsFor(data, b, req.objective) : null)
  if (first.length) {
    const ch = blessed(toBuild(ctx, first[0]!))
    if (ch) {
      ctx.blessings = ch.zones.length ? ch.zones : undefined
      ctx.memo.clear()
      first = first.map(s => finish(ctx, s, s.key)).sort(cmp)
    }
  }
  // Ricompletamento dalle migliori strutture trovate (vedi reseed), poi scambi di strumenti e Reliquie (polish).
  const again = ctx.profile.reseedTop > 0 ? reseed(ctx, first, altWidth, owned) : []
  const done = dedupe([...first, ...again].sort(cmp))
  // Rifinitura delle migliori build: spostare scelte di livello da un elemento a un altro (vedi refine); le
  // migliori del primo completamento anche dopo gli scambi, e le migliori ricompletate.
  const refined = new Map<string, State>()
  const keep = (r: State) => { if (!refined.has(r.key)) refined.set(r.key, r) }
  for (const s of first.slice(0, ctx.profile.refineTop)) keep(refine(ctx, s))
  for (const s of [...first.slice(0, ctx.profile.polishTop), ...again.slice(0, ctx.profile.polishTop)]) keep(refine(ctx, polish(ctx, s, owned)))
  const all = [...refined.values(), ...done.filter(s => !refined.has(s.key))].sort(cmp)
  const best = all[0]
  // benedizioni della build migliore, scelte con la sua build
  const chosen = blessed(toBuild(ctx, best))
  const build = chosen ? withBlessings(toBuild(ctx, best), chosen.zones) : toBuild(ctx, best)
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

  const candidates = all.slice(0, SPEED_CANDIDATES).map(s => toBuild(ctx, s))
  return { build, steps: planSteps(data, build, score, req.objective, new Set(owned)), score, alternatives, excluded, candidates, blessings: chosen?.advice ?? null }
}
