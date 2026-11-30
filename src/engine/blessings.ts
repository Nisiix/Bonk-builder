/**
 * Benedizioni (altari Unown, Snorlax, Dojo) e Altare di Porygon: quante e quali prendere, per modalità e difficoltà.
 *
 * Gioco (bundle, parafrasato; tabelle in data/blessings.ts): ogni fonte fa un'offerta di chiavi diverse a caso, con
 * la rarità tirata come per gli strumenti (fortuna, livello, zona) e mai sotto quella minima della fonte; il
 * giocatore ne sceglie una (o due all'altare dorato). Il Dojo fa scegliere la statistica alla rarità della cintura.
 * Porygon propone 3 coppie guadagno/perdita: se ne prende una, o nessuna.
 *
 * Modello del motore (campo medio, come il resto):
 * - quante offerte: il valore atteso per fonte e zona (altari del mapa con i loro livelli, Snorlax con la sua
 *   probabilità, un Dojo, un Porygon); nella modalità senza fine le fonti ricompaiono, quindi crescono col tempo
 *   sopravvissuto (punto fisso come il livello);
 * - quale chiave: la build ordina le chiavi per guadagno nel punteggio della modalità (una benedizione in più sopra
 *   quelle già prese); da un'offerta di k chiavi tra N disponibili si prende la migliore, quindi la chiave al posto i
 *   arriva con probabilità C(N − i, k − 1) / C(N, k) (le prime due di k per l'altare dorato). L'ordine si ricalcola
 *   a ogni zona (le benedizioni si sommano), il Dojo prende la migliore;
 * - rarità: il valore atteso del moltiplicatore dell'offerta, e per i Proiettili quella dalla rara in su;
 * - Porygon: guadagno e perdita valutati uno per uno (somma dei due effetti, approssimazione del motore), poi la
 *   migliore delle 3 coppie estratte o nessuna se tutte peggiorano, in media su estrazioni fisse.
 * Speedrun: quali fonti valgono il loro tempo lo decide il piano (speedplan.ts, speedBlessings).
 */
import {
  ALTARS_CLASSIC, ALTARS_ENDLESS, ALTAR_TIERS, BLESSINGS, BLESSINGS_UNMODELED, BLESSING_RARITY_MULT, COMET, DOJO_BELT_RARITY, DOJO_PER_ZONE, DOWSING_ALTARS,
  ENDLESS_RESPAWN, EPIC_FROM, EPIC_SHARE, GOLDEN_BASE, GOLDEN_MAX, PORYGON, PORYGON_OPTIONS, PORYGON_PER_ZONE, RARE_SHARE, SNORLAX_CHANCE,
  SNORLAX_CHANCE_MAX, SNORLAX_CLASSIC, SNORLAX_ENDLESS, TOTEM_BLESSING,
} from '../../data/blessings'
import { CLASSIC_EVENT_TIMES, ENDLESS_EVENTS, EVENTS_EARLY, EVENTS_EARLY_MIN, ZONE_SECONDS } from '../../data/director-events'
import type { AltarTier, BlessingDef } from '../../data/blessings'
import { fusionTypeCls } from './combat'
import { blessingAmount } from './effects'
import { CHESTS_PER_ZONE, DOWSING_CHESTS, FREE_CHESTS_PER_ZONE, mapCount, mapSize, reachShare, sweepSeconds, zoneStops } from './economy'
import { buildStats, scoreTotal, validUnions } from './objectives'
import { CLASSIC_ZONES, DEFAULT_TIER } from './pressure'
import type { BlessingZone, Build, GameData, Objective, StatKey } from './types'

/**
 * Scelta del motore: cintura del Dojo provata (3 = nera, rarità leggendaria). Il gioco ne offre una per cintura; il
 * motore assume la prova più difficile superata.
 */
export const DOJO_BELT = 3
/** Scelta del motore: tempo della prova del Dojo nello Speedrun (il limite più alto delle prove, prudente). */
export const DOJO_TRIAL_SEC = 85
/**
 * Scelta del motore: zona del tiro di rarità nella modalità senza fine. Il motore non ha zone nell'endless: si usa
 * la zona 1 (la rarità più bassa, prudente).
 */
export const ENDLESS_RARITY_STAGE = 1
/** Scelta del motore: estrazioni fisse (seme fisso) per la media della scelta di Porygon. */
export const PORYGON_DRAWS = 2000
/** Scelta del motore: chiavi mostrate per fase (le più prese in quella zona). */
export const PHASE_KEYS_SHOWN = 4

/** Note «non valutato» delle benedizioni (oltre a quelle delle fonti non modellate). */
export const BLESSINGS_MODEL_UNMODELED: readonly string[] = [
  ...BLESSINGS_UNMODELED,
  'benedizioni: ondate in più degli altari epici e dorati durante la carica non valutate (né i KO in più né il pericolo)',
  'benedizioni: scelte come valore atteso (campo medio); la chiave offerta e la rarità sono a caso nel gioco',
]

export type BlessingSource = 'altare' | 'snorlax' | 'dojo' | 'porygon' | 'cometa' | 'dominante'
/** Eventi che arrivano la prima volta a `first` s e poi ogni `every` s (in media): quanti tra a e b s. */
export const eventsBetween = (first: number, every: number, a: number, b: number): number => {
  const n = (t: number) => (t >= first ? 1 + (t - first) / every : 0)
  return Math.max(0, n(b) - n(a))
}
/** Secondi di zona dei Dominanti della zona classica `z` (da 0) a difficoltà `tier` (gli eventi arrivano prima). */
export function totemTimes(z: number, tier: number): number[] {
  const T = CLASSIC_EVENT_TIMES
  const early = EVENTS_EARLY[Math.max(0, Math.min(EVENTS_EARLY.length - 1, tier))]!
  const at = [z === 0 ? T.totemZone1 : T.totem[0], ...T.totem.slice(1), ...(tier >= T.totemLate.fromTier ? [T.totemLate.at] : [])]
  return at.map(t => Math.max(Math.min(t, EVENTS_EARLY_MIN), t - early)).filter(t => t < ZONE_SECONDS)
}
/** Un'offerta attesa di un tratto della partita: `count` offerte uguali (valore atteso). */
export interface Offer {
  source: BlessingSource
  tier?: AltarTier['key']
  zone: number
  count: number
  min: number
  offers: number
  picks: number
  mult: number
  /** Dojo: la statistica si sceglie, a questa rarità. */
  free?: number
}

/** Ordine delle chiavi di un tratto e unità usate. */
export interface ZoneRanking {
  order: string[]
  gains: Record<string, number>
  luck: number
  level: number
  stage: number
  /** Porygon: guadagno nel punteggio di ogni guadagno e perdita (peso 1). */
  porygon?: { gain: Record<string, number>; loss: Record<string, number> }
}

export interface BlessingAdvice {
  /** Chiavi in ordine di priorità (quelle che migliorano il punteggio della modalità). */
  order: string[]
  /** Benedizioni attese da prendere in tutto (arrotondato). */
  count: number
  /** Benedizioni attese per fonte (arrotondate; Porygon: usi). */
  sources: { source: BlessingSource; count: number }[]
  /** Per tratto (zone 1, 2, 3; senza fine: i tratti delle fasi): le chiavi più prese e quante benedizioni. */
  phases: { zone: number; keys: string[]; count: number; porygon?: { gain: string; losses: string[] } }[]
  /** Porygon: guadagno consigliato e perdite da accettare (le meno dannose), null se conviene rifiutare. */
  porygon: { gain: string; losses: string[]; count: number } | null
  /**
   * Per elemento della mappa o evento (altari Unown, Snorlax, Dojo, Porygon, Dominanti, cometa), solo quelli che ci
   * sono nella modalità: se prenderlo e le chiavi da scegliere (in ordine; Dojo: quella da scegliere).
   */
  elements?: BlessingElement[]
  /** Effetti non valutati. */
  unmodeled: string[]
}

export interface BlessingElement { source: BlessingSource; take: boolean; keys: string[] }
/** Nomi italiani degli elementi delle benedizioni (per «Cosa prendere in mappa» e la sezione Benedizioni). */
export const BLESSING_ELEMENT_NAME: Readonly<Record<BlessingSource, string>> = {
  altare: 'Altari Unown', snorlax: 'Snorlax', dojo: 'Dojo', porygon: 'Altare di Porygon', dominante: 'Dominanti', cometa: 'Cometa',
}

export interface BlessingChoice { zones: BlessingZone[]; advice: BlessingAdvice; rankings: ZoneRanking[]; schedule: Offer[][]; endlessSec?: number }

/** Contesto del tratto: livello (tiro di rarità) per tratto; modalità senza fine: secondi sopravvissuti. */
export interface BlessingCtx {
  levels: number[]; endlessSec?: number; endlessPhaseSecs?: number
  /** Velocità di ogni tratto (la build della fase); assente = quella della build. */
  moveSpeeds?: number[]
}

const EPS = 1e-9

/** Probabilità della rarità di un'offerta (indice 0–4) con rarità minima `min` (gioco: tiro degli strumenti). */
export function rarityDist(luck: number, level: number, stage: number, min = 0): number[] {
  const a = Math.max(0, luck), s = a / 100
  const c = level + a / 8 + (stage - 1) * 12
  const l = (x: number, y: number) => Math.min(1, Math.max(0, (c - x) / (y - x)))
  const w = [70 / (1 + s), 24 * (1 + 0.5 * s), 5 * (1 + s) ** 2 * l(3, 10), 0.9 * (1 + s) ** 3 * l(8, 18), 0.12 * (1 + s) ** 4 * l(14, 26)]
  const tot = w.reduce((x, y) => x + y, 0)
  const p = w.map(x => x / tot)
  const out = [0, 0, 0, 0, 0]
  for (let i = 0; i < 5; i++) out[Math.max(min, i)] += p[i]!
  return out
}

/** Moltiplicatore di rarità atteso e, per i Proiettili, probabilità di poterli vedere (rarità ≥ 2) e numero atteso. */
export function offerValue(dist: number[], mult = 1): { e: number; projP: number; projN: number } {
  let e = 0, projP = 0, projN = 0
  dist.forEach((p, n) => {
    e += p * BLESSING_RARITY_MULT[n]! * mult
    if (n >= 2) { projP += p; projN += p * blessingAmount('projectiles', BLESSING_RARITY_MULT[n]! * mult) }
  })
  return { e, projP, projN: projP > 0 ? projN / projP : 0 }
}

const binom = (n: number, k: number): number => {
  if (k < 0 || k > n) return 0
  let r = 1
  for (let i = 1; i <= k; i++) r = r * (n - k + i) / i
  return r
}
/**
 * Probabilità che la chiave al posto i (da 1) sia tra le `picks` scelte di un'offerta di k chiavi tra N
 * (senza rimpiazzo; si scelgono le migliori): Σ_b<picks C(i − 1, b) C(N − i, k − 1 − b) / C(N, k).
 */
export function pickWeights(N: number, k: number, picks = 1): number[] {
  const kk = Math.min(k, N)
  const tot = binom(N, kk)
  const out: number[] = []
  for (let i = 1; i <= N; i++) {
    let s = 0
    for (let b = 0; b < Math.min(picks, kk); b++) s += binom(i - 1, b) * binom(N - i, kk - 1 - b)
    out.push(tot > 0 ? s / tot : 0)
  }
  return out
}

/** Livelli degli altari di un mapa con A altari (gioco): conteggi attesi per livello con la probabilità del dorato. */
export function altarTiers(A: number, luck: number): Record<AltarTier['key'], number> {
  const epic = A >= EPIC_FROM ? Math.max(1, Math.round(EPIC_SHARE * A)) : 0
  const rare = Math.min(A - epic, Math.round(RARE_SHARE * A))
  const out = { comune: Math.max(0, A - epic - rare), raro: rare, epico: epic, dorato: 0 }
  if (A > 0) {
    const g = Math.min(GOLDEN_MAX, GOLDEN_BASE * Math.sqrt(Math.max(1, 1 + Math.max(0, luck) / 100)))
    const first: AltarTier['key'] = epic > 0 ? 'epico' : rare > 0 ? 'raro' : 'comune'
    out[first] -= g; out.dorato = g
  }
  return out
}
/** Snorlax dà una benedizione con questa probabilità (gioco). */
export const snorlaxChance = (luck: number): number => Math.min(SNORLAX_CHANCE_MAX, SNORLAX_CHANCE * (1 + Math.max(0, luck) / 100))

/**
 * Chiavi `keys` che la build di una fase può usare (requisiti con le sue mosse e Unioni): una benedizione per mosse
 * che la fase non ha ancora non si propone lì.
 */
export function phaseBlessingKeys(data: GameData, ph: { monKey: string; level: number; moves: { key: string }[]; unions: [string, string][] }, keys: string[]): string[] {
  const ok = new Set(eligibleBlessings({ monKey: ph.monKey, level: ph.level, moves: ph.moves.map(m => m.key), unions: ph.unions, items: {}, relics: [], vitamins: {} }, data).map(b => b.key))
  return keys.filter(k => ok.has(k))
}

/** Requisiti della build per le chiavi (gioco: classi e archetipi delle mosse del giocatore, fusioni comprese). */
export function eligibleBlessings(build: Build, data: GameData): BlessingDef[] {
  const fused = validUnions(build, data)
  const inUnion = new Set(fused.flatMap(u => [u.a.key, u.b.key]))
  const moves = build.moves.flatMap(k => { const m = data.moves.find(x => x.key === k); return m && !inUnion.has(k) ? [m] : [] })
  const cls = new Set([...moves.map(m => m.cls), ...fused.map(u => fusionTypeCls(u.fusion, u.a, u.b).cls)])
  const stats = (arch: string) => data.archetypes?.[arch as keyof NonNullable<GameData['archetypes']>]?.stats ?? []
  const archStats = [...moves.map(m => stats(m.arch)), ...fused.map(() => stats('fusion'))]
  const has = (st: 'count' | 'speed') => archStats.some(x => x.includes(st))
  return BLESSINGS.filter(b => !b.needs || (b.needs === 'physical' || b.needs === 'special' ? cls.has(b.needs) : has(b.needs)))
}

/**
 * Offerte attese per tratto. Partita classica: per zona gli altari (mapCount(5) + Zahorí dalla zona 2, ai loro
 * livelli), 2 Snorlax × probabilità, il Dojo e Porygon. Senza fine: altari mapCount(3), 1 Snorlax, 1 Dojo che
 * ricompaiono (200, 240, 300 s dopo l'uso), Porygon una volta; tratti [0, s), [s, 2s), [2s, fine].
 */
export function blessingSchedule(build: Build, data: GameData, endless: boolean, lucks: number[], ctx: BlessingCtx, moveSpeed = 1): Offer[][] {
  const size = mapSize(data, build.map)
  const dowsing = Math.max(0, build.items['dowsing-machine'] ?? 0)
  const dojoRarity = DOJO_BELT_RARITY[DOJO_BELT]!
  const out: Offer[][] = []
  const altars = (z: number, A: number, luck: number, scale: number) => {
    const tiers = altarTiers(A, luck)
    return ALTAR_TIERS.flatMap(t => (tiers[t.key] * scale > EPS ? [{ source: 'altare' as const, tier: t.key, zone: z, count: tiers[t.key] * scale, min: t.min, offers: t.offers, picks: t.picks, mult: 1 }] : []))
  }
  const std = (source: BlessingSource, z: number, count: number): Offer => ({ source, zone: z, count, min: 0, offers: 3, picks: 1, mult: 1 })
  if (!endless) {
    for (let z = 0; z < CLASSIC_ZONES; z++) {
      const luck = lucks[z] ?? 0
      // fermate raggiungibili a piedi nel tempo della zona (casse comprese): la velocità conta solo se il giro non ci sta
      const stops = mapCount(CHESTS_PER_ZONE, size) + mapCount(FREE_CHESTS_PER_ZONE, size) + (z > 0 ? DOWSING_CHESTS * dowsing : 0) + zoneStops(size, z, dowsing)
      const r = reachShare(size, stops, moveSpeed, ZONE_SECONDS)
      out.push([
        ...altars(z, mapCount(ALTARS_CLASSIC, size) + (z > 0 ? DOWSING_ALTARS * dowsing : 0), luck, r),
        std('snorlax', z, SNORLAX_CLASSIC * snorlaxChance(luck) * r),
        { source: 'porygon', zone: z, count: PORYGON_PER_ZONE * r, min: 0, offers: PORYGON_OPTIONS, picks: 1, mult: 1 },
        { source: 'dojo', zone: z, count: DOJO_PER_ZONE * r, min: dojoRarity, offers: 1, picks: 1, mult: 1, free: dojoRarity },
        { source: 'dominante', zone: z, count: totemTimes(z, build.difficulty ?? DEFAULT_TIER).length, min: TOTEM_BLESSING.min, offers: TOTEM_BLESSING.offers, picks: TOTEM_BLESSING.picks, mult: 1 },
      ])
    }
    return out
  }
  const T = Math.max(0, ctx.endlessSec ?? 0), s = ctx.endlessPhaseSecs ?? Infinity
  const bounds = [0, Math.min(T, s), Math.min(T, 2 * s), T]
  // usi attesi tra a e b: tutti all'inizio, poi uno ogni `respawn` s per oggetto (campo medio)
  // un giro di tutte le fermate (altari, Snorlax, Dojo) a piedi: se dura più della ricomparsa, si ripassa a ogni giro
  const tour = sweepSeconds(size, mapCount(ALTARS_ENDLESS, size) + SNORLAX_ENDLESS + DOJO_PER_ZONE, moveSpeed)
  const uses = (n: number, respawn: number, a: number, b: number) => n * ((a === 0 ? 1 : 0) + Math.max(0, b - a) / Math.max(respawn, tour))
  for (let z = 0; z < 3; z++) {
    const a = bounds[z]!, b = bounds[z + 1]!
    if (z > 0 && b - a <= EPS) { out.push([]); continue }
    const luck = lucks[z] ?? 0
    const A = mapCount(ALTARS_ENDLESS, size)
    out.push([
      ...altars(z, A, luck, A > 0 ? uses(1, ENDLESS_RESPAWN.altar, a, b) : 0),
      std('snorlax', z, uses(SNORLAX_ENDLESS, ENDLESS_RESPAWN.snorlax, a, b) * snorlaxChance(luck)),
      ...(z === 0 ? [{ source: 'porygon' as const, zone: z, count: PORYGON_PER_ZONE, min: 0, offers: PORYGON_OPTIONS, picks: 1, mult: 1 }] : []),
      { source: 'dojo' as const, zone: z, count: uses(DOJO_PER_ZONE, ENDLESS_RESPAWN.dojo, a, b), min: dojoRarity, offers: 1, picks: 1, mult: 1, free: dojoRarity },
      { source: 'cometa' as const, zone: z, count: eventsBetween(COMET.first, COMET.every, a, b), min: COMET.min, offers: COMET.offers, picks: COMET.picks, mult: 1 },
      { source: 'dominante' as const, zone: z, count: eventsBetween(ENDLESS_EVENTS.totem.first, ENDLESS_EVENTS.totem.every, a, b), min: TOTEM_BLESSING.min, offers: TOTEM_BLESSING.offers, picks: TOTEM_BLESSING.picks, mult: 1 },
    ])
  }
  return out
}

/** Generatore fisso (mulberry32) per le estrazioni di Porygon: stesso risultato a ogni calcolo. */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
/**
 * Scelta attesa di Porygon (gioco: 3 guadagni diversi tra i 12, 3 perdite diverse tra quelle con perdita e non tra i
 * guadagni, coppia i = guadagno i + perdita i; si prende la migliore o nessuna). Valore di una coppia = guadagno +
 * perdita valutati uno per uno. Ritorna il peso atteso di ogni guadagno e perdita presi (somma ≤ 1).
 */
const porygonCache = new Map<string, { gain: Record<string, number>; loss: Record<string, number> }>()
export function porygonWeights(gain: Record<string, number>, loss: Record<string, number>): { gain: Record<string, number>; loss: Record<string, number> } {
  const key = JSON.stringify([gain, loss])
  const hit = porygonCache.get(key)
  if (hit) return hit
  if (porygonCache.size > 2000) porygonCache.clear()
  const stats = PORYGON.map(p => p.stat)
  const withLoss = PORYGON.filter(p => p.loss).map(p => p.stat)
  const g: Record<string, number> = {}, l: Record<string, number> = {}
  const r = rng(0x9e3779b9)
  const shuffle = <T,>(xs: T[]) => { const a = xs.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!] } return a }
  for (let d = 0; d < PORYGON_DRAWS; d++) {
    const gs = shuffle(stats).slice(0, PORYGON_OPTIONS)
    const ls = shuffle(withLoss.filter(s => !gs.includes(s))).slice(0, PORYGON_OPTIONS)
    let best = -1, bestV = EPS
    for (let i = 0; i < Math.min(gs.length, ls.length); i++) {
      const v = (gain[gs[i]!] ?? 0) + (loss[ls[i]!] ?? 0)
      if (v > bestV) { bestV = v; best = i }
    }
    if (best < 0) continue
    g[gs[best]!] = (g[gs[best]!] ?? 0) + 1 / PORYGON_DRAWS
    l[ls[best]!] = (l[ls[best]!] ?? 0) + 1 / PORYGON_DRAWS
  }
  const out = { gain: g, loss: l }
  porygonCache.set(key, out)
  return out
}

/** Chiavi ordinate per guadagno (a pari, l'ordine del gioco). */
const ordered = (keys: string[], gains: Record<string, number>) =>
  keys.map((k, i) => ({ k, i, g: gains[k] ?? 0 })).sort((a, b) => b.g - a.g || a.i - b.i).map(x => x.k)

/** Somma `v` alla chiave `k`. */
const addTo = (r: Record<string, number>, k: string, v: number) => { if (v > EPS) r[k] = (r[k] ?? 0) + v }

/**
 * Benedizioni attese dalle offerte di un tratto con l'ordine `rank` (chiavi disponibili, la migliore prima).
 * I Proiettili compaiono solo nelle offerte di rarità ≥ 2: miscela delle due liste con quella probabilità.
 */
function allocate(offers: Offer[], rank: ZoneRanking, eligible: string[]): Record<string, number> {
  const keys: Record<string, number> = {}
  const withProj = rank.order.filter(k => eligible.includes(k))
  const noProj = withProj.filter(k => k !== 'projectiles')
  const hasProj = withProj.length !== noProj.length
  for (const o of offers) {
    if (o.source === 'porygon' || !(o.count > EPS)) continue
    const dist = rarityDist(rank.luck, rank.level, rank.stage, o.min)
    const v = offerValue(dist, o.mult)
    if (o.free !== undefined) {
      const best = withProj[0] ?? noProj[0]
      const e = BLESSING_RARITY_MULT[o.free]! * o.mult
      if (best) addTo(keys, best, o.count * blessingAmount(best, e))
      continue
    }
    const mix: [string[], number][] = hasProj ? [[noProj, 1 - v.projP], [withProj, v.projP]] : [[noProj, 1]]
    for (const [list, p] of mix) {
      if (!(p > EPS) || !list.length) continue
      const w = pickWeights(list.length, o.offers, o.picks)
      list.forEach((k, i) => addTo(keys, k, o.count * p * w[i]! * (k === 'projectiles' ? v.projN : v.e)))
    }
  }
  return keys
}

/** Punteggio della modalità per la scelta (Speedrun: le lotte con la build; il tempo lo conta il piano). */
const scoreOf = (b: Build, data: GameData, objective: Objective) => { const v = scoreTotal(b, data, objective); return Number.isFinite(v) ? v : -1e9 }

/**
 * Scelta delle benedizioni per la build (senza le sue benedizioni) e la modalità: tratto per tratto, l'ordine delle
 * chiavi per guadagno sopra quelle già prese, poi le offerte attese, Porygon e il Dojo. `filter` tiene solo alcune
 * offerte (piano dello Speedrun); `rankings` riusa gli ordini già calcolati (nessuna valutazione in più).
 */
export function chooseBlessings(
  base: Build, data: GameData, objective: Objective, ctx: BlessingCtx,
  opts: { filter?: (o: Offer) => boolean; rankings?: ZoneRanking[] } = {},
): BlessingChoice {
  const build: Build = { ...base }
  delete build.blessings
  const endless = objective === 'survival'
  const eligible = eligibleBlessings(build, data).map(b => b.key)
  const acc: BlessingZone[] = []
  const rankings: ZoneRanking[] = []
  const schedule: Offer[][] = []
  const allSchedule: Offer[][] = []
  const segs = endless ? 3 : CLASSIC_ZONES
  const moveSpeed = buildStats(build, data, objective)?.moveSpeed ?? 1
  for (let z = 0; z < segs; z++) {
    const cur: Build = { ...build, blessings: acc.map(x => ({ ...x })) }
    let rank = opts.rankings?.[z]
    if (!rank) {
      const luck = buildStats(cur, data, objective)?.luck ?? 0
      const stage = endless ? ENDLESS_RARITY_STAGE : z + 1
      const level = Math.max(1, ctx.levels[z] ?? build.level)
      const unit = offerValue(rarityDist(luck, level, stage, 0)).e
      const b0 = scoreOf(cur, data, objective)
      const gains: Record<string, number> = {}
      for (const k of eligible) {
        const amt = k === 'projectiles' ? 1 : unit
        gains[k] = scoreOf({ ...build, blessings: [...cur.blessings!, { keys: { [k]: amt } }] }, data, objective) - b0
      }
      rank = { order: ordered(eligible, gains), gains, luck, level, stage }
    }
    const sched = blessingSchedule(build, data, endless, [...rankings.map(r => r.luck), rank.luck, rank.luck, rank.luck], ctx, ctx.moveSpeeds?.[z] ?? moveSpeed)[z] ?? []
    const offers = opts.filter ? sched.filter(opts.filter) : sched
    schedule.push(offers)
    allSchedule.push(sched)
    // le chiavi del tratto (Dojo compreso) prima di Porygon: Porygon si valuta sopra quelle
    const nonPory = offers.filter(o => o.source !== 'porygon')
    const keys = allocate(nonPory, rank, eligible)
    const zone: BlessingZone = { keys }
    const pory = offers.find(o => o.source === 'porygon')
    if (pory && pory.count > EPS) {
      if (!rank.porygon) {
        const withKeys: Build = { ...build, blessings: [...cur.blessings!, { keys }] }
        const b0 = scoreOf(withKeys, data, objective)
        const gain: Record<string, number> = {}, loss: Record<string, number> = {}
        for (const p of PORYGON) {
          gain[p.stat] = scoreOf({ ...withKeys, blessings: [...withKeys.blessings!, { keys: {}, porygon: { gain: { [p.stat]: 1 }, loss: {} } }] }, data, objective) - b0
          if (p.loss) loss[p.stat] = scoreOf({ ...withKeys, blessings: [...withKeys.blessings!, { keys: {}, porygon: { gain: {}, loss: { [p.stat]: 1 } } }] }, data, objective) - b0
        }
        rank = { ...rank, porygon: { gain, loss } }
      }
      const w = porygonWeights(rank.porygon!.gain, rank.porygon!.loss)
      const scale = (r: Record<string, number>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v * pory.count]))
      if (Object.keys(w.gain).length) zone.porygon = { gain: scale(w.gain), loss: scale(w.loss) }
    }
    rankings.push(rank)
    acc.push(zone)
  }
  // tratti vuoti in coda (senza fine finita presto) non servono
  while (acc.length && !Object.keys(acc[acc.length - 1]!.keys).length && !acc[acc.length - 1]!.porygon) acc.pop()
  return { zones: acc, advice: adviceOf(acc, rankings, schedule, allSchedule), rankings, schedule, ...(ctx.endlessSec !== undefined ? { endlessSec: ctx.endlessSec } : {}) }
}

/** Benedizioni attese di un'offerta (Porygon: usi). */
const blessingsOf = (o: Offer) => o.count * (o.source === 'porygon' ? 1 : o.picks)

/**
 * Scelta del motore: due perdite di Porygon il cui danno al punteggio differisce meno di questo sono pari (rumore del
 * punteggio, per esempio quando il punteggio è saturo); tra pari si consigliano prima le statistiche che la build di
 * solito non usa (PORYGON_LOSS_PREFERRED), poi le altre per danno.
 */
export const PORYGON_LOSS_TIE = 0.002
export const PORYGON_LOSS_PREFERRED: readonly StatKey[] = ['xpGain', 'duration', 'statusChance', 'moveSpeed']

/** Le due perdite da accettare: le meno dannose, e tra le pari quelle preferite. */
export function porygonLosses(loss: Record<string, number>): string[] {
  const keys = Object.keys(loss).sort((a, b) => loss[b]! - loss[a]! || (a < b ? -1 : 1))
  if (!keys.length) return []
  const top = loss[keys[0]!]!
  const pref = (k: string) => { const i = PORYGON_LOSS_PREFERRED.indexOf(k as StatKey); return i < 0 ? Infinity : i }
  const ties = keys.filter(k => loss[k]! >= top - PORYGON_LOSS_TIE).sort((a, b) => pref(a) - pref(b) || loss[b]! - loss[a]! || (a < b ? -1 : 1))
  return [...ties, ...keys.filter(k => !ties.includes(k))].slice(0, 2)
}

/** Consiglio per la pagina: chiavi per priorità, quante, per fonte, per tratto e Porygon (solo nomi e numero). */
export function adviceOf(zones: BlessingZone[], rankings: ZoneRanking[], schedule: Offer[][], all: Offer[][] = schedule): BlessingAdvice {
  const useful = (r: ZoneRanking | undefined, k: string) => (r?.gains[k] ?? 0) > EPS
  const last = rankings[Math.max(0, Math.min(rankings.length, zones.length) - 1)]
  const taken = new Set(zones.flatMap(z => Object.keys(z.keys)))
  const order = (last?.order ?? []).filter(k => useful(last, k) && taken.has(k))
  const offers = schedule.slice(0, Math.max(1, zones.length)).flat()
  const bySource = (s: BlessingSource) => offers.filter(o => o.source === s).reduce((a, o) => a + blessingsOf(o), 0)
  const sources = (['altare', 'snorlax', 'dojo', 'porygon', 'cometa', 'dominante'] as const).map(source => ({ source, count: Math.round(bySource(source)) })).filter(x => x.count > 0)
  const porygonOf = (r: ZoneRanking | undefined, z: BlessingZone | undefined) => {
    if (!r?.porygon || !z?.porygon) return undefined
    const gains = Object.entries(z.porygon.gain).filter(([k]) => (r.porygon!.gain[k] ?? 0) > EPS).sort((a, b) => (r.porygon!.gain[b[0]]! - r.porygon!.gain[a[0]]!))
    if (!gains.length) return undefined
    const losses = porygonLosses(r.porygon.loss)
    return { gain: gains[0]![0], losses }
  }
  const phases = zones.map((z, i) => {
    const r = rankings[i]
    const keys = Object.entries(z.keys).filter(([k]) => useful(r, k)).sort((a, b) => b[1] - a[1] || (r!.order.indexOf(a[0]) - r!.order.indexOf(b[0]))).slice(0, PHASE_KEYS_SHOWN).map(([k]) => k)
    const count = (schedule[i] ?? []).filter(o => o.source !== 'porygon').reduce((a, o) => a + blessingsOf(o), 0)
    const p = porygonOf(r, z)
    return { zone: i, keys, count: Math.round(count), ...(p ? { porygon: p } : {}) }
  })
  const pz = zones.findIndex(z => z.porygon)
  const p = pz >= 0 ? porygonOf(rankings[pz], zones[pz]) : undefined
  const poryUses = zones.filter(z => z.porygon).length
  // elementi: quelli che la modalità offre (tutte le offerte), presi se il piano tiene le loro offerte
  const exists = new Set(all.flat().filter(o => o.count > EPS).map(o => o.source))
  const counts = new Map(sources.map(x => [x.source, x.count]))
  const ELEMENTS: BlessingSource[] = ['altare', 'snorlax', 'dojo', 'porygon', 'dominante', 'cometa']
  const elements: BlessingElement[] = ELEMENTS.filter(src => exists.has(src)).map(source => {
    if (source === 'porygon') return { source, take: !!p, keys: p ? [p.gain] : [] }
    const take = (counts.get(source) ?? 0) > 0 && order.length > 0
    return { source, take, keys: take ? (source === 'dojo' ? order.slice(0, 1) : order) : [] }
  })
  return {
    order,
    count: Math.round(offers.filter(o => o.source !== 'porygon').reduce((a, o) => a + blessingsOf(o), 0)),
    sources,
    phases,
    porygon: p ? { ...p, count: poryUses } : null,
    elements,
    unmodeled: [...BLESSINGS_MODEL_UNMODELED],
  }
}

/** Nome italiano di una benedizione o di una statistica di Porygon. */
export function blessingName(key: string): string {
  return BLESSINGS.find(b => b.key === key)?.name ?? PORYGON.find(p => p.stat === key as StatKey)?.name ?? key
}

/** Build con le benedizioni scelte. */
export const withBlessings = (b: Build, zones: BlessingZone[]): Build => {
  const out: Build = { ...b }
  if (zones.length) out.blessings = zones
  else delete out.blessings
  return out
}

/** Nessuna benedizione consigliata (Speedrun: nessuna fonte vale il suo tempo). */
/** Elementi della partita classica (senza cometa): per il consiglio vuoto dello Speedrun, nessuno da prendere. */
export const CLASSIC_BLESSING_ELEMENTS: readonly BlessingSource[] = ['altare', 'snorlax', 'dojo', 'porygon', 'dominante']
/** Nessuna benedizione; con `skip` gli elementi della modalità segnati da evitare. */
export const emptyAdvice = (skip: readonly BlessingSource[] = []): BlessingAdvice => ({
  order: [], count: 0, sources: [], phases: [], porygon: null, unmodeled: [...BLESSINGS_MODEL_UNMODELED],
  ...(skip.length ? { elements: skip.map(source => ({ source, take: false, keys: [] })) } : {}),
})
