/**
 * Speedrun con il farm (classifica «victoria más rápida»): tempo della vittoria = Σ zone (tempo nella zona prima di
 * svegliare il guardiano + lotta) + tragitto nel santuario + lotta col leggendario.
 *
 * Gioco (bundle, parafrasato):
 * - il guardiano si sveglia all'altare quando vuoi, senza un tempo minimo; l'altare è su un punto a caso tra il
 *   55% e il 97% del raggio giocabile del mapa (metà del lato − 12, meno 5) dal centro, dove si entra; si va a
 *   6,3 unità al secondo × velocità;
 * - la vita base del guardiano usa la curva della zona al tempo virtuale del risveglio (almeno minMinutes): più
 *   farm, guardiano più duro; il danno dei suoi colpi è quello del direttore in quel momento;
 * - il portale per la zona dopo si apre dove cade il guardiano; nel santuario si entra a 39 unità dall'altare
 *   del leggendario, e non ci sono casse;
 * - le lotte adattano la vita al DPS recente (bossFightSeconds, contatore limitato dalla vita dei nemici) e i
 *   guardiani colpiscono nel tempo (fightGuardian).
 *
 * Modello del motore: in ogni zona si sceglie quanto restare (FARM_STEP, …, FARM_MAX s, almeno il tragitto fino
 * all'altare). Con le ondate della simulazione si fanno KO: esperienza (livello, curva del gioco) e oro (Poké Ball
 * comprate nella zona, più le gratis); ogni FARM_STEP s, al risveglio e nel santuario la build è quella che il
 * budget del momento permette lungo la «scala» verso la build finale (vedi Ladder). Al guardiano la build deve
 * reggerne i colpi (pressure.ts) e vincere la lotta, con le ondate della zona addosso. Si provano tutte le scelte
 * per zona (ricerca ad albero con taglio sul tempo migliore) e vince il tempo totale più basso. La build finale è
 * quella che il budget permette all'ingresso del santuario.
 */
import {
  ALTAR_EDGE, CHESTS_PER_ZONE, DOWSING_CHESTS, ELITE_CHESTS_PER_ZONE, FREE_CHESTS_PER_ZONE, GOLD_PER_KILL, PLAYER_SPEED, chestCost, chestParams,
  chestsAffordableFrom, levelFromXp, mapCount, mapSize, sweepSeconds,
} from './economy'
// tragitti: costanti e giro in economy.ts (servono anche a KO e Sopravvivenza)
export { ALTAR_EDGE, BHH_K, CHEST_INNER, PLAYER_SPEED, sweepSeconds } from './economy'
import { KO_SEARCH_SURVIVE, MAX_UNIONS, PRESSURE_SOURCE, RUN_TIEBREAK, buildStats, pressureInputOf, scoreTotal } from './objectives'
import type { ScoreBreakdown } from './objectives'
import {
  CLASSIC_ZONES, DEFAULT_TIER, SPEED_UNMODELED, guardianAt, guardianSeconds, legendarySeconds, pressureTable, runClone, runDead, runFightGuardian, runNewZone, runRebind, runSegment, runStart,
} from './pressure'
import type { PressureInput, PressureTable, RunState } from './pressure'
import { actions, annotate, annotateMap, formAt, picksOf, stateOf, sum, toBuild, unlocksFor, ups } from './phases'
import type { BuildPhase, Budget, PState } from './phases'
import { ALTAR_TIERS, CHARGE_PER_ZONE, CHARGE_ZONE_CAP, SECRET_KEY_SPEEDUP, SNORLAX_CLASSIC, SNORLAX_GOLD_PER_ZONE } from '../../data/blessings'
import type { AltarTier } from '../../data/blessings'
import { DOJO_TRIAL_SEC, chooseBlessings, totemTimes, withBlessings } from './blessings'
import type { BlessingChoice, Offer } from './blessings'
import { MOVE_LEVEL } from './stats'
import type { Build, GameData, Mon, Objective, StatBlock } from './types'

/** Passo della griglia del tempo nella zona prima del guardiano, e massimo (scelte del motore). */
export const FARM_STEP = 60
export const FARM_MAX = 600
/** Altare del guardiano (gioco): tra queste frazioni del raggio dell'altare (lato / 2 − ALTAR_EDGE) dal centro. */
export const ALTAR_BAND: readonly [number, number] = [0.55, 0.97]
/** Santuario (gioco): distanza dall'ingresso all'altare del leggendario. */
export const SANCTUARY_WALK = 39

/** Distanza media dall'ingresso all'altare del guardiano su un mapa di lato `size` (raggio uniforme nella fascia). */
export const altarDistance = (size: number): number => (ALTAR_BAND[0] + ALTAR_BAND[1]) / 2 * Math.max(0, size / 2 - ALTAR_EDGE)
export const SPEED_PLAN_UNMODELED: readonly string[] = [
  'Speedrun: tragitto in linea retta fino all\'altare (senza ostacoli); casse e Super Ball raggiunte in proporzione al tempo nella zona; negozio, caramelle e oro dei guardiani non valutati; la build cambia ogni minuto di farm',
]

/** Una zona del piano: secondi di tragitto stimato, risveglio del guardiano (s di zona), lotta, fine (s dall'inizio). */
export interface SpeedLeg {
  zone: number; travelSec: number; wakeSec: number; fightSec: number; endSec: number
  /** Livello e Poké Ball aperte alla lotta; la build della lotta. */
  level: number; balls: number; build: Build
  /** Esperienza raccolta fin qui (dopo il guardiano della zona). */
  xp?: number
}
export interface SpeedPlan {
  /** Durata della corsa: zone, tragitto nel santuario e lotta col leggendario. */
  totalSec: number
  legs: SpeedLeg[]
  sanctuarySec: number; legendarySec: number
  /**
   * Build all'ingresso del santuario (quella finale), col Pokémon della build cercata (`monKey` della build finale
   * data) anche se a quel livello la forma è ancora quella prima (la simulazione usa la forma vera, `form`).
   */
  final: Build; form: string; level: number; balls: number
  /** KO della corsa (ondate durante il farm e le lotte coi guardiani). */
  kos: number
  /** Esperienza raccolta all'ingresso del santuario. */
  xp?: number
}

/** Parte della build che costa scelte di livello (mosse, Unioni, ★, vitamine). */
type PickPart = Pick<PState, 'moves' | 'unions' | 'stars' | 'vitamins'>
/**
 * Scala verso la build finale: la sequenza golosa di aggiunte (le stesse azioni delle fasi) per guadagno nel
 * punteggio dello Speedrun (lotte con la build), divisa in tre corsie indipendenti: scelte di livello, strumenti,
 * Reliquie. Con un budget si prende in ogni corsia il prefisso più lungo che ci sta: budget più grandi danno build
 * che contengono quelle più piccole.
 */
export interface Ladder {
  /** Livello da cui si offre ogni mossa (learn.ts): un passo con una mossa non ancora offerta aspetta. */
  unlock?: ReadonlyMap<string, number>
  picks: { part: PickPart; picks: number; unions: number }[]
  items: { items: Record<string, number>; n: number }[]
  relics: string[][]
}

const empty = (): PState => ({ moves: {}, unions: [], stars: {}, items: {}, relics: [], vitamins: {} })
const pickPart = (s: PState): PickPart => ({ moves: s.moves, unions: s.unions, stars: s.stars, vitamins: s.vitamins })
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Un salto di più livelli della stessa mossa, vitamina o ★ (la golosa lo sceglie per guadagno medio) diventa una
 * scala di passi da una scelta: con un budget a metà del salto si prende la parte che ci sta, non il passo prima.
 */
function unitSteps(a: PickPart, b: PickPart): PickPart[] {
  for (const f of ['moves', 'vitamins', 'stars'] as const) {
    const ka = a[f] as Record<string, number>, kb = b[f] as Record<string, number>
    const diff = Object.keys(kb).filter(k => kb[k] !== ka[k])
    if (diff.length !== 1 || !(diff[0]! in ka) || !same({ ...b, [f]: ka }, a)) continue
    const k = diff[0]!, out: PickPart[] = []
    for (let v = ka[k]! + 1; v <= kb[k]!; v++) out.push({ ...a, [f]: { ...ka, [k]: v } })
    return out
  }
  return [b]
}

/**
 * Scala della build `final` (in cache per build). `order`: la modalità che ordina le aggiunte (Speedrun: lotte coi
 * guardiani; KO e Sopravvivenza, per la partita che cresce: il loro punteggio).
 */
const ladders = new WeakMap<GameData, Map<string, Ladder>>()
export function ladderOf(data: GameData, final: Build, slots: number, order: Objective = 'speed'): Ladder {
  let byBuild = ladders.get(data)
  if (!byBuild) { byBuild = new Map(); ladders.set(data, byBuild) }
  // la scala non dipende dalle benedizioni (le aggiunge il piano, tratto per tratto)
  if (final.blessings || final.mapPicks) { final = { ...final }; delete final.blessings; delete final.mapPicks }
  const key = `${order}|${slots}|${JSON.stringify(final)}`
  const hit = byBuild.get(key)
  if (hit) return hit
  const top = stateOf(final)
  // mosse offerte per livello lungo la linea (Lega completa: le mosse della build finale vengono dalla richiesta)
  const mon = data.mons.find(m => m.key === final.monKey)
  const unlock = mon ? unlocksFor(data, mon, final) : undefined
  const B: Budget = { level: final.level, picks: picksOf(top), items: sum(top.items), relics: top.relics.length, unions: top.unions.length, slots }
  // punteggio delle lotte che pesa quanto si resiste (le build piccole muoiono: senza, il salto della penalità decide)
  const value = (s: PState) => { const v = scoreTotal(toBuild(final, s, final.level, final.monKey), data, order, KO_SEARCH_SURVIVE); return Number.isFinite(v) ? v : -1e9 }
  let cur = empty(), curV = value(cur)
  const seq: PState[] = [cur]
  for (let guard = 0; guard < 600; guard++) {
    // la partita comincia con una mossa (gioco): il primo passo è la mossa iniziale migliore
    const all = actions(cur, top, B, true).filter(a => Object.keys(cur.moves).length || Object.keys(a.next.moves).length)
    if (!all.length) break
    // prima i passi che il gioco offre già al livello minimo per pagarli (scelte + 1): la scala segue gli sblocchi
    const now = unlock ? all.filter(a => Object.keys(a.next.moves).every(k => (unlock.get(k) ?? 0) <= picksOf({ ...a.next, items: {}, relics: [] }) + 1)) : all
    const acts = now.length ? now : all
    // guadagno per scelta; se nessuna aggiunta guadagna, quella che perde meno (la scala arriva alla build finale)
    let best = acts[0]!, bestRate = -Infinity, bestV = -Infinity
    for (const a of acts) {
      const v = value(a.next)
      const rate = (v - curV) / Math.max(1, a.cost)
      if (rate > bestRate) { bestRate = rate; best = a; bestV = v }
    }
    cur = best.next; curV = bestV
    seq.push(cur)
  }
  const out: Ladder = { ...(unlock ? { unlock } : {}), picks: [{ part: pickPart(seq[0]!), picks: 0, unions: 0 }], items: [{ items: {}, n: 0 }], relics: [[]] }
  for (let i = 1; i < seq.length; i++) {
    const a = seq[i - 1]!, b = seq[i]!
    if (!same(a.items, b.items)) out.items.push({ items: b.items, n: sum(b.items) })
    else if (!same(a.relics, b.relics)) out.relics.push(b.relics)
    else for (const part of unitSteps(pickPart(a), pickPart(b))) out.picks.push({ part, picks: picksOf({ ...part, items: {}, relics: [] }), unions: part.unions.length })
  }
  byBuild.set(key, out)
  return out
}

/** Budget di un momento della corsa: scelte di livello, strumenti (Poké Ball aperte, al più `itemsCap`), Reliquie e Unioni. */
export interface RunBudget { level: number; balls: number; relics: number; unions: number }

/** Stato della scala con il budget `b`: in ogni corsia il prefisso più lungo che ci sta. */
export function walkLadder(l: Ladder, b: RunBudget, itemsCap: number): PState {
  const picks = ups(b.level)
  let p = 0
  const offered = (part: PickPart) => !l.unlock || Object.keys(part.moves).every(k => (l.unlock!.get(k) ?? 0) <= b.level)
  while (p + 1 < l.picks.length && l.picks[p + 1]!.picks <= picks && l.picks[p + 1]!.unions <= b.unions && offered(l.picks[p + 1]!.part)) p++
  let i = 0
  const items = Math.min(itemsCap, b.balls)
  while (i + 1 < l.items.length && l.items[i + 1]!.n <= items) i++
  let r = 0
  while (r + 1 < l.relics.length && l.relics[r + 1]!.length <= b.relics) r++
  return { ...l.picks[p]!.part, items: l.items[i]!.items, relics: l.relics[r]! }
}

/**
 * Economia della corsa: oro, Poké Ball comprate (in tutto e nella zona), gratis delle zone finite, esperienza (già ×
 * esperienza della build); della zona in corso le casse e le Super Ball (con la prima élite) e il tempo per raggiungerle tutte.
 */
interface Econ {
  gold: number; spent: number; bought: number; boughtZone: number; free: number; xp: number; kills: number
  chests: number; freeZone: number; sweep: number
}
/** Frazione delle casse della zona raggiunte dopo `t` s nella zona. */
const reach = (e: Econ, t: number) => (e.sweep > 0 ? Math.min(1, t / e.sweep) : 1)
const freeAt = (e: Econ, t: number) => e.free + Math.floor(reach(e, t) * e.freeZone + 1e-9)

interface Ctx {
  data: GameData; tab: PressureTable; final: Build; top: PState; mon: Mon; ladder: Ladder; itemsCap: number; size: number
  inputs: Map<string, { build: Build; input: PressureInput; stats: StatBlock } | null>
  best: SpeedPlan | null
  /** Tempi di farm imposti per zona (speedRunAt); assente = tutte le scelte. */
  fixed?: readonly number[]
  /** Solo le corse che all'ingresso del santuario hanno tutta la build finale (al suo livello). */
  complete: boolean
  /** Benedizioni: secondi in più per zona (cariche e giro delle fonti prese) e fine minima della zona (altare dorato). */
  bless?: BlessingCost[]
}

/** Tempo delle fonti di benedizioni prese in una zona dello Speedrun: secondi in più prima della lotta, fine minima. */
export interface BlessingCost {
  extraSec: number; minWake: number
  /** Snorlax presi che non danno la benedizione: Pokédollari (max(30 × zona, metà del prezzo della prossima Poké Ball)). */
  snorlaxGold?: number
}

/**
 * Build e ingresso della simulazione per lo stato della scala al livello `level` (in cache). `zones`: tratti delle
 * benedizioni già presi (assente = tutti).
 */
function inputAt(ctx: Ctx, s: PState, level: number, zones?: number, zone?: number) {
  const form = formAt(ctx.data, ctx.mon, level).key
  const build: Build = { ...toBuild(ctx.final, s, level, form, zones), ...(zone ? { zone } : {}) }
  const key = JSON.stringify(build)
  if (ctx.inputs.has(key)) return ctx.inputs.get(key)!
  const p = pressureInputOf(build, ctx.data, 'speed')
  const out = p ? { build, input: p.input, stats: p.stats } : null
  ctx.inputs.set(key, out)
  return out
}

/**
 * A `t` s della zona `zone`: compra le Poké Ball raggiunte che l'oro permette e restituisce budget e build del momento.
 * Le benedizioni della zona contano dalla lotta (`fight`): prima solo quelle delle zone già finite.
 */
function now(ctx: Ctx, e: Econ, zone: number, t: number, fight = false) {
  const zones = zone + (fight ? 1 : 0)
  const level = levelFromXp(e.xp)
  // la build per i prezzi: quella del budget prima degli acquisti (fortuna, Pepite, Zahorí, Trifoglio)
  const unions = Math.min(MAX_UNIONS, zone + 1), relics = Math.min(3, zone + 1)
  const before = inputAt(ctx, walkLadder(ctx.ladder, { level, balls: e.bought + freeAt(e, t), relics, unions }, ctx.itemsCap), level, zones, zone + 1)
  if (before) {
    const c = chestParams(before.build, ctx.data, before.stats)
    const here = Math.floor(reach(e, t) * (e.chests + (zone > 0 ? DOWSING_CHESTS * c.dowsing : 0)) + 1e-9)
    const n = chestsAffordableFrom(e.bought, e.gold - e.spent, c.luck, c.nuggets, c.clover, Math.max(0, here - e.boughtZone))
    e.spent += n.spent; e.bought += n.count; e.boughtZone += n.count
  }
  const budget: RunBudget = { level, balls: e.bought + freeAt(e, t), relics, unions }
  return { budget, at: inputAt(ctx, walkLadder(ctx.ladder, budget, ctx.itemsCap), level, zones, zone + 1) }
}

/** Raccoglie i KO di un pezzo di corsa nell'economia (oro ed esperienza con le statistiche della build). */
const sink = (ctx: Ctx, e: Econ, s: StatBlock) => {
  const xpMul = Math.max(0, s.xpGain) * ctx.tab.diff.xpMult, goldMul = GOLD_PER_KILL * Math.max(0, s.gold)
  return (k: number, each: number) => { e.xp += k * each * xpMul; e.gold += k * goldMul; e.kills += k }
}

/** Istanti di risveglio provati nella zona: il tragitto, poi la griglia (almeno il tragitto). */
function wakeTimes(ctx: Ctx, zone: number, travel: number): number[] {
  if (ctx.fixed) return [Math.max(travel, ctx.fixed[zone] ?? 0)]
  const out = [travel]
  for (let t = FARM_STEP; t <= FARM_MAX; t += FARM_STEP) if (t > travel) out.push(t)
  return out
}

/** Zona `zone` da `t0` s di corsa: farm, poi per ogni istante di risveglio la lotta e le zone dopo (o il santuario). */
function zoneFrom(ctx: Ctx, zone: number, run: RunState, econ: Econ, t0: number, legs: SpeedLeg[]): void {
  const { data, tab } = ctx
  const chests = mapCount(CHESTS_PER_ZONE, ctx.size), freeZone = mapCount(FREE_CHESTS_PER_ZONE, ctx.size) + ELITE_CHESTS_PER_ZONE
  const e: Econ = { ...econ, boughtZone: 0, chests, freeZone, sweep: 0 }
  const start = now(ctx, e, zone, 0).at
  if (!start) return
  e.sweep = sweepSeconds(ctx.size, chests + freeZone, start.stats.moveSpeed)
  const travel = altarDistance(ctx.size) / (PLAYER_SPEED * Math.max(0.1, start.stats.moveSpeed))
  const farm = runClone(run)
  let t = 0
  for (const w of wakeTimes(ctx, zone, travel)) {
    if (ctx.best && t0 + w >= ctx.best.totalSec) return
    // farm fino al risveglio, a pezzi di FARM_STEP s con la build del momento
    while (t < w - 1e-9 && !runDead(farm)) {
      const end = Math.min(w, (Math.floor(t / FARM_STEP + 1e-9) + 1) * FARM_STEP)
      const at = now(ctx, e, zone, t).at
      if (!at) return
      runRebind(farm, at.input)
      runSegment(farm, tab, zone, at.input, t, end - t, sink(ctx, e, at.stats))
      t = end
    }
    if (runDead(farm)) return
    // lotta col guardiano: deve reggerne i colpi e vincere, con le ondate addosso
    const fe: Econ = { ...e }
    const fr = runClone(farm)
    // benedizioni della zona: cariche e giro delle fonti prima del risveglio, con le ondate (le casse non avanzano)
    const bc = ctx.bless?.[zone]
    const wake = bc ? Math.max(w + bc.extraSec, bc.minWake) : w
    if (wake > w + 1e-9) {
      if (ctx.best && t0 + wake >= ctx.best.totalSec) continue
      const pre = now(ctx, fe, zone, w).at
      if (!pre) continue
      runRebind(fr, pre.input)
      runSegment(fr, tab, zone, pre.input, w, wake - w, sink(ctx, fe, pre.stats))
      if (runDead(fr)) continue
    }
    // Snorlax senza benedizione: Pokédollari (prezzo della prossima Poké Ball senza fortuna né Pepite: stima)
    if (bc?.snorlaxGold) fe.gold += bc.snorlaxGold * Math.max(SNORLAX_GOLD_PER_ZONE * (zone + 1), 0.5 * chestCost(fe.bought, 0, 0))
    const { budget, at } = now(ctx, fe, zone, w, true)
    const g = guardianAt(data, tab, zone, wake)
    if (!at || !g) continue
    runRebind(fr, at.input)
    const secs = guardianSeconds(data, tab, g, wake, at.input)
    if (!Number.isFinite(secs)) continue
    // lotta nel tempo: colpi del guardiano e ondate (vedi fightGuardian)
    if (!runFightGuardian(data, tab, g, wake, at.input, fr, secs, sink(ctx, fe, at.stats))) continue
    fe.xp += (g.xp ?? 0) * Math.max(0, at.stats.xpGain) * tab.diff.xpMult
    // prima del portale: le Poké Ball raggiunte durante la lotta; poi le casse della zona restano lì
    now(ctx, fe, zone, w + secs, true)
    fe.free = freeAt(fe, w + secs)
    runNewZone(fr)
    const leg: SpeedLeg = { zone, travelSec: travel, wakeSec: wake, fightSec: secs, endSec: t0 + wake + secs, level: budget.level, balls: budget.balls, build: at.build, xp: fe.xp }
    if (zone + 1 < CLASSIC_ZONES) zoneFrom(ctx, zone + 1, fr, fe, t0 + wake + secs, [...legs, leg])
    else sanctuary(ctx, fe, [...legs, leg])
  }
}

/** Santuario: la build che il budget permette all'ingresso, il tragitto fino all'altare e la lotta col leggendario. */
function sanctuary(ctx: Ctx, e: Econ, legs: SpeedLeg[]): void {
  const level = levelFromXp(e.xp)
  const budget: RunBudget = { level, balls: e.bought + e.free, relics: 3, unions: MAX_UNIONS }
  const s = walkLadder(ctx.ladder, budget, ctx.itemsCap)
  if (ctx.complete && !(level >= ctx.final.level && same(s, ctx.top))) return
  const at = ctx.complete ? inputAt(ctx, s, ctx.final.level, undefined, 4) : inputAt(ctx, s, level, undefined, 4)
  if (!at) return
  const end = legs[legs.length - 1]!.endSec
  let walk = 0, fight = 0
  if (ctx.tab.legendary) {
    walk = SANCTUARY_WALK / (PLAYER_SPEED * Math.max(0.1, at.stats.moveSpeed))
    fight = legendarySeconds(ctx.data, ctx.tab, at.input)
    if (!Number.isFinite(fight)) return
  }
  const total = end + walk + fight
  if (ctx.best && total >= ctx.best.totalSec) return
  ctx.best = { totalSec: total, legs, sanctuarySec: walk, legendarySec: fight, final: ctx.complete ? ctx.final : { ...at.build, monKey: ctx.final.monKey }, form: at.build.monKey, level, balls: budget.balls, kos: e.kills, xp: e.xp }
}

/** Il piano dello Speedrun si può fare: mappa con guardiani e lotte nei dati. */
export function speedPlanData(data: GameData, b: Pick<Build, 'map' | 'difficulty'>): boolean {
  return !!b.map && !!data.bossFights && !!pressureTable(data, b.map, b.difficulty ?? DEFAULT_TIER)?.guardians
}
/** Nessuna corsa col farm arriva alla vittoria (vedi optimizer). */
export const SPEED_PLAN_FAILED = 'Speedrun: nessuna corsa col farm (fino a 10 minuti per zona) regge ondate e guardiani fino alla vittoria; punteggio delle sole lotte, sotto ogni corsa vinta'

function plan(data: GameData, final: Build, slots: number, itemsCap: number, complete: boolean, fixed?: readonly number[], bless?: BlessingCost[], order: Objective = 'speed'): SpeedPlan | null {
  const mon = data.mons.find(m => m.key === final.monKey)
  if (!mon || !final.map) return null
  const tab = pressureTable(data, final.map, final.difficulty ?? DEFAULT_TIER)
  if (!tab?.guardians || !data.bossFights) return null
  const ctx: Ctx = {
    data, tab, final, top: walkLadder(ladderOf(data, final, slots, order), { level: Infinity, balls: Infinity, relics: 3, unions: MAX_UNIONS }, itemsCap), mon,
    ladder: ladderOf(data, final, slots, order), itemsCap, size: mapSize(data, final.map), inputs: new Map(), best: null, complete,
    ...(fixed ? { fixed } : {}), ...(bless ? { bless } : {}),
  }
  const first = inputAt(ctx, walkLadder(ctx.ladder, { level: 1, balls: 0, relics: 1, unions: 1 }, itemsCap), 1, 0, 1)
  if (!first) return null
  zoneFrom(ctx, 0, runStart(first.input), { gold: 0, spent: 0, bought: 0, boughtZone: 0, free: 0, xp: 0, kills: 0, chests: 0, freeZone: 0, sweep: 0 }, 0, [])
  return ctx.best
}

/**
 * Piano dello Speedrun più rapido per la build finale `final` (null senza mappa, guardiani o lotte nei dati, o se
 * nessuna scelta arriva alla vittoria). `slots`: slot delle mosse; `itemsCap`: copie di strumenti al più.
 * `complete`: solo le corse che hanno tutta `final` (al suo livello) all'ingresso del santuario; altrimenti la build
 * finale è quella che il budget permette lì.
 */
export function speedPlan(data: GameData, final: Build, slots: number, itemsCap: number, complete = false, bless?: BlessingCost[]): SpeedPlan | null {
  return plan(data, final, slots, itemsCap, complete, undefined, bless)
}

/** Corsa con i secondi di farm imposti per zona (`farm[z]`, almeno il tragitto); null se non arriva alla vittoria. */
export function speedRunAt(data: GameData, final: Build, farm: readonly number[], slots: number, itemsCap: number, complete = false, bless?: BlessingCost[], order: Objective = 'speed'): SpeedPlan | null {
  return plan(data, final, slots, itemsCap, complete, farm, bless, order)
}

/**
 * KO e Sopravvivenza: la partita con la build che cresce lungo la scala della build finale (come lo Speedrun), restando
 * in ogni zona fino a `stay` s prima di svegliare il guardiano (KO: fino allo sciame finale). Livelli e Poké Ball delle
 * fasi vengono da qui, non dalla build di fine fase giocata dal primo secondo. Se la corsa non regge, si riprova
 * restando meno (GROWTH_STAYS × `stay`, come i KO che vanno prima dal guardiano); null se nessuna arriva in fondo.
 * In cache per build.
 */
export const GROWTH_STAYS: readonly number[] = [59 / 60, 0.95, 0.9, 0.8, 2 / 3, 0.5, 0.3]
const growthCache = new WeakMap<GameData, Map<string, SpeedPlan | null>>()
export function growthRun(data: GameData, final: Build, slots: number, itemsCap: number, stay: number, order: Objective = 'damage'): SpeedPlan | null {
  let m = growthCache.get(data)
  if (!m) { m = new Map(); growthCache.set(data, m) }
  const key = `${order}|${slots}|${itemsCap}|${stay}|${JSON.stringify(final)}`
  if (m.has(key)) return m.get(key)!
  if (m.size > 500) m.clear()
  let out: SpeedPlan | null = null
  for (const f of GROWTH_STAYS) {
    const t = Math.round(stay * f)
    out = speedRunAt(data, final, [t, t, t], slots, itemsCap, false, undefined, order)
    if (out) break
  }
  m.set(key, out)
  return out
}

const mmss = (s: number) => { const t = Math.round(s); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}` }

/** Fasi dello Speedrun dal piano: build a ogni guardiano (Inizio, Metà) e all'ingresso del santuario (Fine). */
export function speedPhases(data: GameData, p: SpeedPlan): BuildPhase[] {
  const mon = data.mons.find(m => m.key === p.final.monKey)
  if (!mon) return []
  const fused = (b: Build) => new Set(b.unions.flat())
  const mk = (key: BuildPhase['key'], b: Build, untilSec: number, level: number, balls: number): BuildPhase => ({
    key, untilSec, level, monKey: b.monKey,
    moves: b.moves.map(k => ({ key: k, level: fused(b).has(k) ? MOVE_LEVEL : b.moveLevels?.[k] ?? MOVE_LEVEL })), unions: b.unions, fusionStars: { ...(b.fusionStars ?? {}) },
    items: b.items, relics: b.relics, vitamins: b.vitamins, economy: [], balls, survives: true, notes: [],
  })
  const [a, m] = p.legs
  if (!a || !m) return []
  const phases = [
    mk('inizio', a.build, a.endSec, a.level, a.balls),
    mk('meta', m.build, m.endSec, m.level, m.balls),
    mk('fine', p.final, p.totalSec, p.level, p.balls),
  ]
  annotate(data, mon, p.final, phases, [...p.legs.map(l => ({ bought: l.balls, free: 0, level: l.level })).slice(0, 2), { bought: p.balls, free: 0, level: p.level }])
  annotateMap(data, p.final, phases, false)
  // note dello Speedrun: quanto restare in ogni zona prima di svegliare il guardiano
  p.legs.forEach((l, i) => {
    const ph = phases[Math.min(i, 2)]!
    const farm = l.wakeSec - l.travelSec
    ph.notes.unshift(farm > 1
      ? `Zona ${l.zone + 1}: sveglia il guardiano a ${mmss(l.wakeSec)} di zona (tragitto fino all'altare circa ${Math.round(l.travelSec)} s, il resto a fare KO per livelli e Poké Ball); lotta di circa ${Math.round(l.fightSec)} s.`
      : `Zona ${l.zone + 1}: vai subito all'altare (circa ${Math.round(l.travelSec)} s) e sveglia il guardiano; lotta di circa ${Math.round(l.fightSec)} s.`)
  })
  const fine = phases[2]!
  fine.notes = fine.notes.filter(n => !n.startsWith('Build finale:'))
  fine.notes.unshift(`Build finale: quella che hai all'ingresso del santuario (Nv. ${p.level}); leggendario in circa ${Math.round(p.legendarySec)} s.`)
  return phases
}


/**
 * Punteggio dello Speedrun col piano: durata della corsa intera (zone col farm, santuario, leggendario) al posto
 * della somma delle lotte; −ln(secondi) + spareggio come runScore. Gli altri campi restano quelli della build.
 */
export function withSpeedPlan(score: ScoreBreakdown, p: SpeedPlan): ScoreBreakdown {
  const unmodeled = score.unmodeled.filter(u => !(u.source === PRESSURE_SOURCE && SPEED_UNMODELED.includes(u.reason)))
  return {
    ...score,
    total: -Math.log(Math.max(p.totalSec, 1e-6)) + RUN_TIEBREAK * (score.margin ?? 0),
    runSec: p.totalSec, survivedSec: p.totalSec, kos: p.kos, completed: true,
    unmodeled: [...unmodeled, ...SPEED_PLAN_UNMODELED.map(reason => ({ source: PRESSURE_SOURCE, reason }))],
    speed: {
      zones: p.legs.map(l => ({ travelSec: l.travelSec, wakeSec: l.wakeSec, fightSec: l.fightSec })),
      sanctuarySec: p.sanctuarySec, legendarySec: p.legendarySec, level: p.level,
    },
  }
}

/**
 * Speedrun: secondi di carica di un altare (gioco): base × (1 + 0,25 × (min(3, zona) − 1)) / (1 + 0,3 × copie della
 * Llave Secreta); `zone` da 1.
 */
export function altarChargeSec(tier: AltarTier, zone: number, secretKeys: number): number {
  return tier.charge * (1 + CHARGE_PER_ZONE * (Math.min(CHARGE_ZONE_CAP, zone) - 1)) / (1 + SECRET_KEY_SPEEDUP * Math.max(0, secretKeys))
}

/** Gruppi di fonti di una zona dello Speedrun che il piano prende o lascia (un gruppo = tutte le fonti uguali). */
export type SpeedSourceGroup = 'porygon' | 'snorlax' | 'comune' | 'raro' | 'epico' | 'dorato' | 'dojo' | 'dominante'
export const SPEED_SOURCE_GROUPS: readonly SpeedSourceGroup[] = ['porygon', 'snorlax', 'comune', 'raro', 'epico', 'dorato', 'dojo', 'dominante']
/** Gruppo di un'offerta (la cometa è solo senza fine: nello Speedrun non c'è). */
const groupOf = (o: Offer): SpeedSourceGroup => (o.source === 'altare' ? o.tier! : o.source === 'cometa' ? 'dominante' : o.source)

/**
 * Tempo delle fonti prese in una zona (scelte del motore): le cariche degli altari, la prova del Dojo (DOJO_TRIAL_SEC)
 * e il giro più corto tra le fonti prese (BHH, come le casse; Snorlax e Porygon contano solo il giro: la scelta è a
 * gioco fermo), in più del tragitto all'altare del guardiano. L'altare dorato si apre dopo il sigillo: la zona dura
 * almeno sigillo + carica.
 */
export function blessingCost(offers: Offer[], zone: number, size: number, moveSpeed: number, secretKeys: number, tier = 0): BlessingCost {
  let charge = 0, points = 0, minWake = 0, snorlaxGold = 0
  for (const o of offers) {
    if (!(o.count > 1e-9)) continue
    if (o.source === 'altare') {
      const t = ALTAR_TIERS.find(x => x.key === o.tier)!
      const c = altarChargeSec(t, zone + 1, secretKeys)
      charge += o.count * c; points += o.count
      if (t.seal > 0) minWake = Math.max(minWake, t.seal + c)
    } else if (o.source === 'snorlax') { points += SNORLAX_CLASSIC; snorlaxGold += Math.max(0, SNORLAX_CLASSIC - o.count) }
    // Dominante: si aspetta il suo arrivo (dal più tardi dei Dominanti presi) e lo si sconfigge
    else if (o.source === 'dominante') { const at = totemTimes(zone, tier); if (at.length) minWake = Math.max(minWake, at[Math.max(0, Math.round(o.count) - 1)] ?? at.at(-1)!) }
    else if (o.source === 'dojo') { charge += o.count * DOJO_TRIAL_SEC; points += o.count }
    else points += o.count
  }
  const tour = points > 1e-9 ? sweepSeconds(size, points, moveSpeed) : 0
  return { extraSec: charge + tour, minWake, ...(snorlaxGold > 1e-9 ? { snorlaxGold } : {}) }
}

export interface SpeedBlessings { plan: SpeedPlan; choice: BlessingChoice; groups: SpeedSourceGroup[][]; /** Tempo delle fonti prese per zona. */ cost: BlessingCost[] }

/**
 * Benedizioni dello Speedrun: quali fonti valgono il loro tempo. Ordini delle chiavi dalla build finale (punteggio
 * delle lotte), poi scelta golosa: a ogni passo il gruppo di fonti (di una zona) che accorcia di più la corsa coi
 * tempi di farm del piano senza benedizioni; infine il piano intero (farm libero) con le fonti scelte. null se
 * nessuna fonte accorcia la corsa.
 */
export function speedBlessings(data: GameData, final: Build, slots: number, itemsCap: number, complete: boolean, base: SpeedPlan): SpeedBlessings | null {
  if (!final.map) return null
  const bare: Build = { ...final }
  delete bare.blessings
  const levels = base.legs.map((l, i) => Math.round(((i ? base.legs[i - 1]!.level : 1) + l.level) / 2))
  const full = chooseBlessings(bare, data, 'speed', { levels })
  const size = mapSize(data, final.map)
  const ms = buildStats(bare, data, 'speed')?.moveSpeed ?? 1
  const keys = Math.max(0, bare.items['secret-key'] ?? 0)
  const farm = base.legs.map(l => l.wakeSec)
  const pick = (sel: SpeedSourceGroup[][]) => {
    const ch = chooseBlessings(bare, data, 'speed', { levels }, { filter: o => sel[o.zone]!.includes(groupOf(o)), rankings: full.rankings })
    const cost = ch.schedule.map((offers, z) => blessingCost(offers, z, size, ms, keys, final.difficulty ?? 0))
    return { ch, cost, build: withBlessings(bare, ch.zones) }
  }
  let sel: SpeedSourceGroup[][] = Array.from({ length: CLASSIC_ZONES }, () => [])
  let bestSec = base.totalSec
  for (let guard = 0; guard < CLASSIC_ZONES * SPEED_SOURCE_GROUPS.length; guard++) {
    let next: SpeedSourceGroup[][] | null = null, nextSec = bestSec
    for (let z = 0; z < CLASSIC_ZONES; z++) for (const g of SPEED_SOURCE_GROUPS) {
      if (sel[z]!.includes(g) || !full.schedule[z]!.some(o => groupOf(o) === g && o.count > 1e-9)) continue
      const trial = sel.map((x, i) => (i === z ? [...x, g] : x))
      const p = pick(trial)
      const run = speedRunAt(data, p.build, farm, slots, itemsCap, complete, p.cost)
      if (run && run.totalSec < nextSec - 1e-6) { nextSec = run.totalSec; next = trial }
    }
    if (!next) break
    sel = next; bestSec = nextSec
  }
  if (sel.every(x => !x.length)) return null
  const p = pick(sel)
  const planned = speedPlan(data, p.build, slots, itemsCap, complete, p.cost)
  const fixed = speedRunAt(data, p.build, farm, slots, itemsCap, complete, p.cost)
  const win = [planned, fixed].filter((x): x is SpeedPlan => !!x).sort((a, b) => a.totalSec - b.totalSec)[0]
  if (!win || win.totalSec >= base.totalSec - 1e-6) return null
  return { plan: win, choice: p.ch, groups: sel, cost: p.cost }
}
