/**
 * Fasi della build (Inizio, Metà e Fine partita): che cosa avere alla fine di ogni zona della partita classica per
 * arrivare alla build finale.
 *
 * - Inizio partita: zona 1, dall'inizio al suo guardiano. Metà partita: zona 2, fino al suo guardiano. Fine partita:
 *   dall'inizio della zona 3 al santuario, poi Prórroga o senza fine. La build finale (quella dell'ottimizzatore) è
 *   completa all'inizio della zona 3: strumenti, Reliquie e mosse; i livelli della zona 3 vanno in livelli.
 * - Budget di ogni fase dalla simulazione dei KO (si resta nella zona fino allo sciame finale): livello raggiunto
 *   con l'esperienza delle bajas e la curva del gioco, al basso dell'intervallo (KO_LOW_SHARE dell'esperienza: la
 *   fase vale anche con meno KO), e Poké Ball aperte con l'oro (economy.ts). Ogni zona si gioca
 *   con la build della sua fase (percorso), quindi i budget si ricalcolano finché le fasi ci stanno.
 * - Percorso: Inizio ⊆ Metà ⊆ build finale (mosse, livelli, Unioni, ★, strumenti, Reliquie, vitamine). Il gioco
 *   permette di togliere: strumenti venduti da Meowth (uno per zona), mosse e vitamine dimenticate da Hypno (uno per
 *   zona, paga; quello che reimpari riparte dal Nv. 1), Reliquie sostituite (quella tolta si perde). Il motore
 *   toglie solo gli strumenti di economia presi all'inizio (vedi economyHelpers): il resto resta.
 * - Obiettivo di una fase: reggere le ondate e il guardiano della zona, poi più bajas possibili nella zona (cioè
 *   pulire in fretta), a parità il punteggio della modalità. Scelta golosa per guadagno per scelta di livello.
 * - Limiti per fase: scelte di livello (livello − 1), strumenti (Poké Ball aperte, al più MAX_ITEM_COPIES), Unioni (una
 *   Macchina di Bill per zona), Reliquie (dagli incensi dei guardiani: una per zona finita, al più 3).
 * - Forma: le evoluzioni della partita ai livelli di Mon.evoLevels (dal roster del gioco o dalla specie).
 */
import { FUSION_MAX_STARS } from './combat'
import { KO_LOW_SHARE, foldZones, levelFromXp } from './economy'
import type { EconomyParts, ZoneEconomy, ZonePart } from './economy'
import { collectEffects } from './effects'
import { translate } from './i18n'
import { MAX_UNIONS, phaseProbe } from './objectives'
import { kitStartFor, lineUnlocks } from './learn'
import { mapNotes } from './mapchoices'
import { mapPicksUpTo } from './mapmods'
import type { LearnOpts } from './learn'
import { MOVE_LEVEL } from './stats'
import type { SpeedPlan } from './speedplan'
import type { Build, GameData, Mon, Objective } from './types'

export type PhaseKey = 'inizio' | 'meta' | 'fine'

export interface BuildPhase {
  key: PhaseKey
  /** Fine della fase (stima): secondi dall'inizio della partita (zone e lotte coi guardiani); 0 se non stimata. */
  untilSec: number
  /** Livello a fine fase (stima). */
  level: number
  /** Forma del Pokémon a fine fase (evoluzioni della partita). */
  monKey: string
  /** Mosse con il loro livello (le mosse di un'Unione sono al livello massimo). */
  moves: { key: string; level: number }[]
  unions: [string, string][]
  fusionStars: Record<string, number>
  items: Record<string, number>
  relics: string[]
  vitamins: Record<string, number>
  /** Strumenti di economia della fase, non nella build finale: si vendono da Meowth quando serve posto. */
  economy: string[]
  /** Poké Ball aperte a fine fase (stima: comprate + gratis). */
  balls: number
  /** La stima regge le ondate e il guardiano della fase (per la fine: la partita classica). */
  survives: boolean
  /** Note in italiano. */
  notes: string[]
  /** Mossa della sola fase: si dimentica da Hypno all'inizio della zona dopo (una per zona). */
  hypno?: string
  /** Benedizioni da prendere nella fase (chiavi in ordine, solo i nomi nella pagina) e quante (stima). */
  blessings?: { keys: string[]; count: number; porygon?: { gain: string; losses: string[] } }
}

export const PHASE_LABEL: Record<PhaseKey, string> = { inizio: 'Inizio partita', meta: 'Metà partita', fine: 'Fine partita (build finale)' }

/** Spiegazione delle fasi per la pagina del piano (italiano). */
export const PHASE_HELP: readonly string[] = [
  'Inizio partita: zona 1, dall\'inizio al suo guardiano.',
  'Metà partita: zona 2, fino al suo guardiano.',
  'Fine partita: dall\'inizio della zona 3 al santuario, poi Prórroga o senza fine. La build finale va completata all\'inizio della zona 3; i livelli della zona 3 vanno in livelli di mossa, ★ e vitamine.',
  'Minuti e livelli sono stime: si resta in ogni zona fino allo sciame finale, raccogliendo tutta l\'esperienza dei nemici sconfitti. Il livello dipende dai KO fatti: la build di ogni fase (forma, mosse, scelte di livello) usa il livello che si raggiunge anche con metà dei KO stimati, così vale anche se ne fai meno.',
]

/** Speedrun: le fasi seguono il farm scelto per ogni zona (speedplan.ts). */
export const PHASE_HELP_SPEED = 'Speedrun: in ogni zona il piano sceglie quanto restare prima di svegliare il guardiano (farm per livelli e Poké Ball, poi la lotta); minuti e livelli seguono quei tempi, e la build finale è quella che hai all\'ingresso del santuario.'

/** Passate massime del ricalcolo dei budget (vedi planPhases). */
export const PHASE_PASSES = 4
/** Strumenti di economia provati nella fase d'inizio (al più). */
export const PHASE_ECONOMY_MAX = 2

export interface PState {
  moves: Record<string, number>
  unions: [string, string][]
  stars: Record<string, number>
  items: Record<string, number>
  relics: string[]
  vitamins: Record<string, number>
}

export interface Budget {
  level: number; picks: number; items: number; relics: number; unions: number; slots: number
  /** Livello da cui il gioco offre ogni mossa (learn.ts, lineUnlocks); assente = tutte da subito. */
  unlock?: ReadonlyMap<string, number>
}
/** La mossa `k` si può imparare entro il budget (livello di sblocco ≤ livello della fase). */
export const canLearn = (B: Pick<Budget, 'level' | 'unlock'>, k: string): boolean => (B.unlock?.get(k) ?? 0) <= B.level

export const ups = (level: number) => Math.max(0, Math.floor(level) - 1)
const ukey = (u: [string, string]) => `${u[0]}+${u[1]}`
export const sum = (r: Record<string, number>) => Object.values(r).reduce((a, n) => a + Math.max(0, n), 0)
const EPS = 1e-9

/** Scelte di livello di uno stato: mosse (la prima è gratis), ★ oltre il primo, livelli di vitamina. */
export function picksOf(s: PState): number {
  const lv = Object.values(s.moves)
  return (lv.length ? lv.reduce((a, n) => a + n, 0) - 1 : 0) + Object.values(s.stars).reduce((a, n) => a + n - 1, 0) + sum(s.vitamins)
}
const usedSlots = (s: PState) => Object.keys(s.moves).length - s.unions.length

/** Lo stato massimo di una build (la build finale o la fase dopo). */
export function stateOf(b: Build): PState {
  const fused = new Set(b.unions.flat())
  return {
    moves: Object.fromEntries(b.moves.map(k => [k, fused.has(k) ? MOVE_LEVEL : b.moveLevels?.[k] ?? MOVE_LEVEL])),
    unions: b.unions.map(u => [u[0], u[1]] as [string, string]),
    stars: Object.fromEntries(b.unions.map(u => [ukey(u as [string, string]), b.fusionStars?.[ukey(u as [string, string])] ?? 1])),
    items: { ...b.items }, relics: [...b.relics], vitamins: Object.fromEntries(Object.entries(b.vitamins).filter(([, n]) => n > 0)),
  }
}

/**
 * Forma del Pokémon della linea di `mon` al livello `level`: si risale con evoFrom finché l'evoluzione non è
 * ancora arrivata (Mon.evoLevels: livello di ogni evoluzione dalla forma base).
 */
export function formAt(data: GameData, mon: Mon, level: number): Mon {
  const levels = mon.evoLevels ?? []
  let cur = mon
  for (let i = levels.length - 1; i >= 0 && level < levels[i]!; i--) {
    const prev = cur.evoFrom ? data.mons.find(m => m.key === cur.evoFrom) : undefined
    if (!prev) break
    cur = prev
  }
  return cur
}

/**
 * Build della fase dallo stato `s`. `zones`: quanti tratti delle benedizioni della build finale tenere (la fase p
 * tiene i tratti fino al suo, p + 1; assente = tutti).
 */
export function toBuild(final: Build, s: PState, level: number, monKey: string, zones?: number): Build {
  // le mosse della build finale nel suo ordine, poi quelle della sola fase (da dimenticare da Hypno)
  const order = [...final.moves.filter(k => k in s.moves), ...Object.keys(s.moves).filter(k => !final.moves.includes(k)).sort()]
  const fused = new Set(s.unions.flat())
  const moveLevels: Record<string, number> = {}
  for (const k of order) if (!fused.has(k) && s.moves[k]! < MOVE_LEVEL) moveLevels[k] = s.moves[k]!
  const fusionStars: Record<string, number> = {}
  for (const u of s.unions) if ((s.stars[ukey(u)] ?? 1) > 1) fusionStars[ukey(u)] = s.stars[ukey(u)]!
  return {
    monKey, level,
    ...(final.map ? { map: final.map } : {}), ...(final.difficulty ? { difficulty: final.difficulty } : {}), ...(final.labMax ? { labMax: true } : {}),
    moves: order, unions: s.unions.map(u => [u[0], u[1]]), items: { ...s.items }, relics: [...s.relics], vitamins: { ...s.vitamins },
    ...(Object.keys(fusionStars).length ? { fusionStars } : {}), ...(Object.keys(moveLevels).length ? { moveLevels } : {}),
    ...blessingsUpTo(final, zones), ...mapPicksUpTo(final, zones),
    // la fase p gioca la zona p + 1: moltiplicatore del danno della zona (la finale: zona 3, il predefinito)
    ...(zones !== undefined && zones >= 1 && zones < 3 ? { zone: zones } : {}),
  }
}
/** Tratti delle benedizioni della build fino al `zones`-esimo (assente = tutti), come campo della build. */
export function blessingsUpTo(final: Build, zones?: number): Pick<Build, 'blessings'> {
  const bl = final.blessings?.slice(0, zones ?? final.blessings.length)
  return bl?.length ? { blessings: bl } : {}
}

interface Ctx {
  data: GameData; objective: Objective; final: Build; mon: Mon
  cache: Map<string, { total: number; econ: EconomyParts | null }>
}

function probe(ctx: Ctx, b: Build) {
  const key = JSON.stringify(b)
  let r = ctx.cache.get(key)
  if (!r) { r = phaseProbe(b, ctx.data, ctx.objective); ctx.cache.set(key, r) }
  return r
}

/** Valore di una build per la fase `p`: regge il guardiano della zona p, poi bajas fino a lì, poi punteggio della modalità. */
function value(ctx: Ctx, b: Build, p: number): number {
  const r = probe(ctx, b)
  const parts = r.econ?.parts ?? []
  const alive = parts.length > p
  const kills = alive ? parts.slice(0, p + 1).reduce((a, z) => a + z.kills, 0) : r.econ?.kills ?? 0
  return (alive ? 1e7 : 0) + kills + 10 * (Number.isFinite(r.total) ? r.total : -1e3)
}

/** Azioni dallo stato `s` verso lo stato massimo `top`, con il loro costo in scelte di livello. */
/**
 * `fine`: solo passi piccoli (scala dello Speedrun, speedplan.ts): un'Unione solo tra due mosse già al livello massimo
 * e senza i ★ insieme.
 */
export function actions(s: PState, top: PState, B: Budget, fine = false): { next: PState; cost: number }[] {
  const out: { next: PState; cost: number }[] = []
  const left = B.picks - picksOf(s)
  const fused = new Set(s.unions.flat())
  const nMoves = Object.keys(s.moves).length
  // mossa nuova al Nv. 1 (la prima è gratis)
  for (const k of Object.keys(top.moves)) {
    if (k in s.moves || usedSlots(s) >= B.slots || !canLearn(B, k)) continue
    const cost = nMoves ? 1 : 0
    if (cost <= left) out.push({ next: { ...s, moves: { ...s.moves, [k]: 1 } }, cost })
  }
  // livelli di una mossa (1, 2, 4 o fino al massimo della build dopo)
  for (const [k, lv] of Object.entries(s.moves)) {
    if (fused.has(k)) continue
    const room = Math.min(top.moves[k]! - lv, left)
    for (const n of new Set([1, 2, 4, room])) if (n >= 1 && n <= room) out.push({ next: { ...s, moves: { ...s.moves, [k]: lv + n } }, cost: n })
  }
  // Unione della build dopo: le due mosse (anche da imparare) al livello massimo, poi la Macchina di Bill
  if (s.unions.length < B.unions) for (const u of top.unions) {
    if (s.unions.some(x => ukey(x) === ukey(u))) continue
    if (u.some(k => !(k in s.moves) && !canLearn(B, k))) continue
    const add = u.filter(k => !(k in s.moves)).length
    if (fine && u.some(k => s.moves[k] !== MOVE_LEVEL)) continue
    const cost = u.reduce((a, k) => a + MOVE_LEVEL - (s.moves[k] ?? 0), 0) - (nMoves === 0 && add ? 1 : 0)
    if (cost > left || usedSlots(s) + add > B.slots) continue
    const fusedState = { ...s, moves: { ...s.moves, [u[0]]: MOVE_LEVEL, [u[1]]: MOVE_LEVEL }, unions: [...s.unions, u] }
    out.push({ next: { ...fusedState, stars: { ...s.stars, [ukey(u)]: 1 } }, cost: Math.max(0, cost) })
    // anche con i ★ della build dopo (quelli che ci stanno): una fusione a ★1 vale spesso meno delle due mosse
    const st = Math.min(top.stars[ukey(u)] ?? 1, 1 + left - Math.max(0, cost))
    if (st > 1 && !fine) out.push({ next: { ...fusedState, stars: { ...s.stars, [ukey(u)]: st } }, cost: Math.max(0, cost) + st - 1 })
  }
  // ★ di una fusione
  for (const u of s.unions) {
    const have = s.stars[ukey(u)] ?? 1, room = Math.min((top.stars[ukey(u)] ?? 1) - have, left, FUSION_MAX_STARS - have)
    for (const n of new Set([1, room])) if (n >= 1 && n <= room) out.push({ next: { ...s, stars: { ...s.stars, [ukey(u)]: have + n } }, cost: n })
  }
  // livelli di vitamina
  for (const [k, max] of Object.entries(top.vitamins)) {
    const have = s.vitamins[k] ?? 0, room = Math.min(max - have, left)
    for (const n of new Set([1, 2, room])) if (n >= 1 && n <= room) out.push({ next: { ...s, vitamins: { ...s.vitamins, [k]: have + n } }, cost: n })
  }
  // strumenti (una copia) e Reliquie: non costano scelte
  if (sum(s.items) < B.items) for (const [k, n] of Object.entries(top.items)) {
    if ((s.items[k] ?? 0) < n) out.push({ next: { ...s, items: { ...s.items, [k]: (s.items[k] ?? 0) + 1 } }, cost: 0 })
  }
  if (s.relics.length < B.relics) for (const r of top.relics) if (!s.relics.includes(r)) out.push({ next: { ...s, relics: [...s.relics, r] }, cost: 0 })
  return out
}

/** Sottoinsieme golosa di `top` per la fase `p` entro il budget: l'azione con il guadagno per scelta più alto. */
function select(ctx: Ctx, top: PState, B: Budget, p: number, form: string): PState {
  let cur: PState = { moves: {}, unions: [], stars: {}, items: {}, relics: [], vitamins: {} }
  let curV = -Infinity
  for (let guard = 0; guard < 400; guard++) {
    let best: PState | null = null, bestV = 0, bestRate = EPS
    for (const a of actions(cur, top, B)) {
      const v = value(ctx, toBuild(ctx.final, a.next, B.level, form, p + 1), p)
      const rate = (v - (Number.isFinite(curV) ? curV : -1e9)) / Math.max(1, a.cost)
      if (rate > bestRate) { bestRate = rate; best = a.next; bestV = v }
    }
    if (!best) break
    cur = best; curV = bestV
  }
  // Verso la build dopo: quel che ci sta ancora entra se non peggiora la fase (a guadagno nullo la golosa si ferma,
  // per esempio quando si fanno già tutte le bajas della zona), prima i passi più grandi.
  for (let guard = 0; guard < 400; guard++) {
    const next = actions(cur, top, B).sort((a, b) => b.cost - a.cost)
    let moved = false
    for (const a of next) {
      const v = value(ctx, toBuild(ctx.final, a.next, B.level, form, p + 1), p)
      if (v >= curV - EPS) { cur = a.next; curV = v; moved = true; break }
    }
    if (!moved) break
  }
  return cur
}

/** Scelta del motore: mosse per Hypno valutate per intero (le migliori al primo assaggio, una al Nv. 1). */
export const HYPNO_CANDIDATES = 3

const withMove = (s: PState, k: string, lv = MOVE_LEVEL): PState => ({ ...s, moves: { ...s.moves, [k]: lv } })
const withoutMove = (s: PState, k: string): PState => { const moves = { ...s.moves }; delete moves[k]; return { ...s, moves } }
/** Scelte di livello spese sulla mossa `k` dello stato (perse quando Hypno la fa dimenticare). */
const spentOn = (s: PState, k: string): number => picksOf(s) - picksOf(withoutMove(s, k))

/**
 * Hypno (gioco: una mossa o vitamina dimenticata per zona, a pagamento): la fase `p` prova una mossa che la build
 * dopo (`next`) non ha, offerta al suo livello; la mossa si dimentica all'inizio della zona dopo. Prima un assaggio
 * (la mossa al Nv. 1 sopra lo stato della fase) per tutte, poi la scelta golosa della fase per le migliori
 * HYPNO_CANDIDATES. null se nessuna migliora la fase.
 */
function hypnoTry(ctx: Ctx, next: PState, cur: PState, B: Budget, p: number, form: string, final: PState): { state: PState; move: string } | null {
  if (!B.unlock) return null
  const val = (s: PState) => value(ctx, toBuild(ctx.final, s, B.level, form, p + 1), p)
  const curV = val(cur)
  // non le mosse della build finale (dimenticarle per reimpararle dal Nv. 1 non serve)
  const cands = [...B.unlock.keys()].filter(k => !(k in next.moves) && !(k in final.moves) && canLearn(B, k))
    .map(k => ({ k, v: val(withMove(cur, k, 1)) }))
    .filter(x => x.v > curV + EPS).sort((a, b) => b.v - a.v || (a.k < b.k ? -1 : 1)).slice(0, HYPNO_CANDIDATES)
  let best: { state: PState; move: string } | null = null, bestV = curV
  for (const { k } of cands) {
    const st = select(ctx, withMove(next, k), B, p, form)
    if (!(k in st.moves)) continue
    const v = val(st)
    if (v > bestV + EPS) { bestV = v; best = { state: st, move: k } }
  }
  return best
}

/** Strumenti di economia del gioco (una voce di economia, nessun effetto non valutato): candidati della fase d'inizio. */
const econCache = new WeakMap<GameData, string[]>()
function economyItems(data: GameData, monKey: string): string[] {
  let out = econCache.get(data)
  if (out) return out
  out = data.items.filter(it => {
    const e = collectEffects({ monKey, level: 1, moves: [], unions: [], items: { [it.key]: 1 }, relics: [], vitamins: {} }, data)
    return e.economy.some(u => u.source === it.key) && !e.unmodeled.some(u => u.source === it.key)
  }).map(it => it.key)
  econCache.set(data, out)
  return out
}

const budgetOf = (z: ZoneEconomy | undefined, cap: number, p: number, slots: number, itemsCap: number, unlock?: ReadonlyMap<string, number>): Budget => {
  // il basso dell'intervallo dei livelli (KO_LOW_SHARE): la fase vale anche con meno KO della simulazione
  const level = Math.max(1, Math.min(cap, z?.levelLow ?? z?.level ?? 1))
  return { level, picks: ups(level), items: Math.min(itemsCap, z ? z.bought + z.free : 0), relics: Math.min(3, p + 1), unions: Math.min(MAX_UNIONS, p + 1), slots, ...(unlock ? { unlock } : {}) }
}

/** Livelli di sblocco delle mosse lungo la linea per la build `final` (mossa iniziale dal kit: kitStartFor). */
export function unlocksFor(data: GameData, mon: Mon, final: Build, opts: LearnOpts = {}): Map<string, number> {
  return lineUnlocks(data, mon, { ...opts, kitStart: kitStartFor(data, mon, final.moves) })
}

const partOf = (ctx: Ctx, b: Build, z: number): ZonePart | undefined => probe(ctx, b).econ?.parts[z]

function addItems(s: PState, keys: string[]): PState {
  const items = { ...s.items }
  for (const k of keys) items[k] = (items[k] ?? 0) + 1
  return { ...s, items }
}

/** Opzioni delle fasi: mosse offerte (LearnOpts) e `hypno: false` per fasi senza mosse da dimenticare (più rapide). */
export interface PhaseOpts extends LearnOpts {
  hypno?: boolean
  /**
   * Partita con la build che cresce (speedplan.ts, growthRun): se c'è, livelli e Poké Ball delle fasi e il livello
   * raggiunto vengono da lì (la build di fine fase giocata dal primo secondo li gonfia).
   */
  growth?: (final: Build) => SpeedPlan | null
}

/**
 * Fasi della build `final` per la modalità `objective`: Inizio e Metà partita scelte dentro la build finale con i
 * budget delle zone 1 e 2, più la Fine partita (la build finale). `slots`: slot delle mosse; `itemsCap`: copie di
 * strumenti al più. `reached`: livello a fine zona 3 del percorso (null se la stima non ci arriva). Vuoto senza
 * mappa o senza simulazione.
 */
export function planPhases(data: GameData, final: Build, objective: Objective, slots: number, itemsCap: number, opts: PhaseOpts = {}): { phases: BuildPhase[]; reached: number | null; builds: Build[] } {
  const none = { phases: [], reached: null, builds: [] }
  const mon = data.mons.find(m => m.key === final.monKey)
  if (!mon || !final.map) return none
  const ctx: Ctx = { data, objective, final, mon, cache: new Map() }
  const F = probe(ctx, final)
  if (!F.econ || !F.econ.parts.length) return none
  const top = stateOf(final)
  const cap = final.level
  const econKeys = economyItems(data, final.monKey).filter(k => !(k in final.items))
  let fold = foldZones(F.econ.parts)
  // la partita con la build che cresce: livello (basso dell'intervallo, KO_LOW_SHARE) e Poké Ball a ogni guardiano
  const grown = opts.growth?.(final) ?? null
  const lowOf = (xp: number | undefined, level: number) => (xp !== undefined ? levelFromXp(xp * KO_LOW_SHARE) : level)
  if (grown && grown.legs.length >= 2) {
    fold = grown.legs.map(l => ({ zone: l.zone, endSec: l.endSec, kills: 0, gold: 0, bought: l.balls, free: 0, level: l.level, levelLow: lowOf(l.xp, l.level) }))
  }
  const unlock = unlocksFor(data, mon, final, opts)
  let B0 = budgetOf(fold[0], cap, 0, slots, itemsCap, unlock), B1 = budgetOf(fold[1], cap, 1, slots, itemsCap, unlock)
  let I: PState = top, M: PState = top, extra: string[] = [], path = fold
  // l'ultima passata usa i budget ridotti senza ricalcolarli: le fasi ci stanno sempre nei budget mostrati
  for (let pass = 0; pass <= PHASE_PASSES; pass++) {
    const f1 = formAt(data, mon, B1.level).key, f0 = formAt(data, mon, B0.level).key
    M = select(ctx, top, B1, 1, f1)
    I = select(ctx, M, B0, 0, f0)
    // strumenti di economia all'inizio, finché c'è posto: se aprono più Poké Ball o danno più livelli entro la zona 2
    extra = []
    const pathOf = (ex: string[]) => {
      const Mx = sum(M.items) + ex.length <= B1.items ? addItems(M, ex) : M
      const parts = [partOf(ctx, toBuild(final, addItems(I, ex), B0.level, f0, 1), 0), partOf(ctx, toBuild(final, Mx, B1.level, f1, 2), 1), F.econ!.parts[2]]
      const ok: ZonePart[] = []
      for (const x of parts) { if (!x) break; ok.push(x) }
      return foldZones(ok)
    }
    const gain = (z: ZoneEconomy[]) => (z.length < 2 ? -Infinity : (z[1]!.bought + z[1]!.free) + 0.5 * z[1]!.level + (z.length > 2 ? 0.25 * z[2]!.level : 0))
    let baseGain = gain(pathOf(extra))
    for (let n = 0; n < PHASE_ECONOMY_MAX && sum(I.items) + extra.length < B0.items; n++) {
      let pick: string | null = null, pickGain = baseGain
      for (const k of econKeys) {
        if (extra.includes(k)) continue
        // la fase d'inizio deve reggere ancora il guardiano
        if (!(value(ctx, toBuild(final, addItems(I, [...extra, k]), B0.level, f0, 1), 0) >= 1e7)) continue
        const g = gain(pathOf([...extra, k]))
        if (g > pickGain + EPS) { pickGain = g; pick = k }
      }
      if (!pick) break
      extra.push(pick); baseGain = pickGain
    }
    path = pathOf(extra)
    if (pass === PHASE_PASSES) break
    // una fase che non regge la sua zona non riduce i budget (la stima della zona manca): resta segnalata
    const n0 = path[0] ? budgetOf(path[0], cap, 0, slots, itemsCap, unlock) : B0, n1 = path[1] ? budgetOf(path[1], cap, 1, slots, itemsCap, unlock) : B1
    // le fasi ci stanno nei budget del percorso: fine; altrimenti si ripete con i budget più piccoli
    if (n0.level >= B0.level && n0.items >= B0.items && n1.level >= B1.level && n1.items >= B1.items) break
    B0 = { ...B0, level: Math.min(B0.level, n0.level), picks: ups(Math.min(B0.level, n0.level)), items: Math.min(B0.items, n0.items) }
    B1 = { ...B1, level: Math.min(B1.level, n1.level), picks: ups(Math.min(B1.level, n1.level)), items: Math.min(B1.items, n1.items) }
  }
  // Hypno: una mossa in più per fase, dimenticata nella zona dopo (una per zona)
  const forget: [string | undefined, string | undefined] = [undefined, undefined]
  if (opts.hypno !== false) {
    const f0 = formAt(data, mon, B0.level).key, f1 = formAt(data, mon, B1.level).key
    const v0 = (s: PState) => value(ctx, toBuild(final, s, B0.level, f0, 1), 0), v1 = (s: PState) => value(ctx, toBuild(final, s, B1.level, f1, 2), 1)
    // Metà: dimenticata nella zona 3; le scelte spese mancano alla build finale, che non si rifà: serve margine
    const hm = hypnoTry(ctx, top, M, B1, 1, f1, top)
    if (hm && picksOf(top) + spentOn(hm.state, hm.move) <= ups(final.level)) {
      M = hm.state; forget[1] = hm.move
      I = select(ctx, M, B0, 0, f0)
    }
    // Inizio: dimenticata nella zona 2; la Metà perde le scelte spese (si rifà se non ci sta più)
    const hi = hypnoTry(ctx, M, I, B0, 0, f0, top)
    if (hi) {
      const w = spentOn(hi.state, hi.move)
      let M2 = M, I2 = hi.state
      if (picksOf(M) + w > B1.picks) {
        M2 = select(ctx, forget[1] ? withMove(top, forget[1]) : top, { ...B1, picks: Math.max(0, B1.picks - w) }, 1, f1)
        I2 = select(ctx, withMove(M2, hi.move), B0, 0, f0)
      }
      if (hi.move in I2.moves && v0(I2) > v0(I) + EPS && v1(M2) >= v1(M) - EPS) {
        I = I2; M = M2; forget[0] = hi.move
        if (forget[1] && !(forget[1] in M.moves)) forget[1] = undefined
      }
    }
  }
  const Mx = sum(M.items) + extra.length <= B1.items ? addItems(M, extra) : M
  const keptInMeta = Mx !== M
  const phases: BuildPhase[] = []
  const builds: Build[] = []
  const mk = (key: PhaseKey, s: PState, p: number, z: ZoneEconomy | undefined, econ: string[], level: number): BuildPhase => {
    // la build finale è quella del Pokémon scelto (anche se la stima del livello è sotto la sua evoluzione)
    const form = key === 'fine' ? mon : formAt(data, mon, level)
    const b = toBuild(final, s, level, form.key, p + 1)
    builds.push(key === 'fine' ? final : b)
    const r = probe(ctx, b)
    const survives = key === 'fine' ? !!r.econ?.completed : (r.econ?.parts.length ?? 0) > p
    return {
      key, untilSec: z?.endSec ?? 0, level, monKey: form.key,
      moves: b.moves.map(k => ({ key: k, level: s.moves[k]! })), unions: b.unions, fusionStars: { ...(b.fusionStars ?? {}) },
      items: b.items, relics: b.relics, vitamins: b.vitamins, economy: econ, balls: z ? z.bought + z.free : 0, survives,
      notes: [],
    }
  }
  phases.push(mk('inizio', addItems(I, extra), 0, path[0], extra, B0.level))
  phases.push(mk('meta', Mx, 1, path[1], keptInMeta ? extra : [], B1.level))
  phases.push(mk('fine', top, 2, path[2], [], final.level))
  annotate(data, mon, final, phases, path)
  annotateMap(data, final, phases, objective === 'survival')
  forget.forEach((k, i) => {
    if (!k) return
    phases[i]!.hypno = k
    phases[i]!.notes.push(`Mossa solo per questa fase: dimentica ${nameOf(data, k, 'move')} da Hypno nella zona ${i + 2} (una mossa per zona, a pagamento) per far posto alla build dopo.`)
  })
  // livello raggiunto: con la partita che cresce, il basso dell'intervallo all'ingresso del santuario (stessa regola delle fasi)
  const reached = grown ? lowOf(grown.xp, grown.level) : path.length >= 3 ? path[2]!.level : null
  return { phases, reached, builds }
}

/** Note degli elementi della mappa scelti (Build.mapPicks) per tratto. */
export function annotateMap(data: GameData, final: Build, phases: BuildPhase[], endless: boolean): void {
  phases.forEach((ph, i) => ph.notes.push(...mapNotes(final.mapPicks?.[i], endless, k => nameOf(data, k, 'item'))))
}

export const nameOf = (data: GameData, key: string, kind: 'mon' | 'move' | 'item'): string => {
  const raw = kind === 'mon' ? data.mons.find(m => m.key === key)?.name : kind === 'move' ? data.moves.find(m => m.key === key)?.name : data.items.find(i => i.key === key)?.name
  if (!raw) return key
  const t = translate(raw, data.dict ?? {})
  return t.missing ? raw : t.text
}

/** Note in italiano delle fasi: forma ed evoluzioni, Unioni nuove, economia, guardiano, completezza della build finale. */
export function annotate(data: GameData, mon: Mon, final: Build, phases: BuildPhase[], path: Pick<ZoneEconomy, 'bought' | 'free' | 'level'>[]): void {
  const evo = mon.evoLevels ?? []
  const chain: Mon[] = [mon]
  for (let m = mon; m.evoFrom; ) { const p = data.mons.find(x => x.key === m.evoFrom); if (!p) break; chain.unshift(p); m = p }
  phases.forEach((ph, i) => {
    const prevLevel = i ? phases[i - 1]!.level : 1
    // evoluzioni nella fase
    evo.forEach((lv, j) => {
      if (lv > prevLevel && lv <= ph.level && chain[j + 1]) ph.notes.push(`Evolve in ${nameOf(data, chain[j + 1]!.key, 'mon')} al Nv. ${lv}.`)
    })
    const next = evo.findIndex(lv => lv > ph.level)
    if (ph.monKey !== mon.key && next >= 0 && chain[next + 1]) ph.notes.push(`Forma a fine fase: ${nameOf(data, ph.monKey, 'mon')} (evolve in ${nameOf(data, chain[next + 1]!.key, 'mon')} al Nv. ${evo[next]}).`)
    const before = new Set(i ? phases[i - 1]!.unions.map(ukey) : [])
    for (const u of ph.unions) if (!before.has(ukey(u))) ph.notes.push(`Unione ${nameOf(data, u[0], 'move')} + ${nameOf(data, u[1], 'move')} alla Macchina di Bill della zona (una per zona; le due mosse al Nv. ${MOVE_LEVEL}).`)
    if (ph.key !== 'fine' && ph.economy.length && (i === 0 || phases[0]!.economy.length)) {
      const names = ph.economy.map(k => nameOf(data, k, 'item')).join(', ')
      if (i === 0) ph.notes.push(`Economia: ${names} per aprire più Poké Ball e salire prima di livello; non è nella build finale: vendilo da Meowth (uno per zona) quando ti serve il posto.`)
      else ph.notes.push(`Tieni ${names} finché c'è posto; vendilo da Meowth prima della zona 3.`)
    }
    if (i === 1 && !ph.economy.length && phases[0]!.economy.length) ph.notes.push(`Vendi ${phases[0]!.economy.map(k => nameOf(data, k, 'item')).join(', ')} da Meowth: serve il posto per gli strumenti della build.`)
    // l'esito della simulazione (ph.survives) non va nelle note: la pagina non mostra i risultati delle prove automatiche
  })
  const fine = phases[2]!
  const needed = Object.values(final.items).reduce((a, n) => a + n, 0)
  const z2 = path[1]
  if (z2 && needed > z2.bought + z2.free) fine.notes.push(`La build finale ha ${needed} strumenti, ma a fine zona 2 la stima apre circa ${z2.bought + z2.free} Poké Ball: completala nella zona 3 (o con negozio ed eventi).`)
  const lastEvo = evo[evo.length - 1]
  if (lastEvo !== undefined && final.level < lastEvo) fine.notes.push(`${nameOf(data, mon.key, 'mon')} arriva al Nv. ${lastEvo}: al Nv. ${final.level} della build sei ancora nella forma prima.`)
  const reached = path[2]?.level
  if (reached !== undefined && reached < final.level) fine.notes.push(`Con queste fasi la stima arriva al Nv. ${reached} a fine zona 3, sotto il Nv. ${final.level} della build: meno livelli di mossa e vitamine.`)
  fine.notes.unshift('Build finale: strumenti, Reliquie e mosse completi all\'inizio della zona 3; i livelli della zona 3 vanno in livelli di mossa, ★ e vitamine.')
}
