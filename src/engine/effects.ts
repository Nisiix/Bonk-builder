import { mapWeather, scaleMod, shareOf, weatherPassiveMods } from './weather'
import { BLESSINGS, PORYGON, PROJECTILES_DOUBLE_AT } from '../../data/blessings'
import { MAP_SOURCE, domeZones, mapModsOf, repeatMod, resolveBuild } from './mapmods'
import { giftsOf } from './randomitems'
import { PASSIVE_RUNTIME } from '../../data/passive-runtime'
import { RUNTIME_EFFECTS } from '../../data/runtime-effects'
import type { RuntimeClass } from '../../data/runtime-effects'
import { specialEffects } from '../../data/special-effects'
import { ENDGAME_LEVEL, computeBaseStats, growthStage, lineStatsMon } from './stats'
import type { BlessingZone, Build, GameData, ItemDef, Mod, Mon, Objective, PassiveDef, PkType, RelicDef, SpeciesExtra, StatBlock, StatKey, VitaminDef } from './types'

export interface EffectCtx {
  /** Statistiche dopo base + tutti i mod semplici (vitamine, strumenti × copie, reliquie, passiva). */
  stats: StatBlock
  build: Build
  data: GameData
  copies: number
  objective?: Objective
}

export interface SpecialEffect {
  key: string
  /** Ritorna il motivo (italiano) se l'effetto non è valutabile in questo contesto. */
  inapplicable?: (ctx: EffectCtx) => string | undefined
  /** Delta ADDITIVI per statistica, calcolati da ctx.stats. */
  evaluate?: (ctx: EffectCtx) => Partial<Record<StatKey, number>>
  /**
   * Bonus ADDITIVI al moltiplicatore di danno di un tipo di mossa (partenza 1): i bonus di tipo del
   * gioco si sommano tra loro, quindi due copie da +0,4 danno ×1,8.
   */
  typeBoost?: (ctx: EffectCtx) => Partial<Record<PkType, number>>
  /** Motivo fisso per un effetto noto ma non modellabile. */
  reason?: string
  /** L'effetto usa costanti provvisorie: il suo guadagno va mostrato come "(stima)". */
  estimated?: true
  /**
   * Moltiplicatore del danno subito quando lo strumento è nella build (gioco: si controlla solo se c'è, non
   * quante copie), applicato anche se il resto dell'effetto non è valutabile.
   */
  dmgTaken?: number
}

export interface Unmodeled { source: string; reason: string }

/**
 * Regola del gioco per applicare i mod, a gruppi (strumenti, Reliquie, passiva, …): prima tutti gli
 * `add` di tutti i gruppi; poi, per ogni gruppo, i `mul` < 1 moltiplicano uno per uno, mentre i `mul`
 * ≥ 1 dello stesso gruppo e della stessa statistica si SOMMANO (×1,3 e ×1,25 → ×1,55). Gruppi diversi
 * si moltiplicano tra loro. Ritorna un nuovo StatBlock.
 */
export function applyModGroups(stats: StatBlock, groups: Mod[][]): StatBlock {
  const out: StatBlock = { ...stats, typeBoost: { ...stats.typeBoost } }
  for (const g of groups) for (const m of g) if (m.add !== undefined) out[m.stat] += m.add
  // Per gruppo: i mod < 1 si moltiplicano, quelli ≥ 1 si sommano tra loro (1 + Σ(mul − 1)) per statistica.
  // Senza Map: per ogni statistica toccata si raccolgono le somme della stessa statistica nel gruppo.
  for (const g of groups) {
    for (let i = 0; i < g.length; i++) {
      const m = g[i]!
      if (m.mul === undefined) continue
      if (m.mul < 1) { out[m.stat] *= m.mul; continue }
      let first = true
      for (let j = 0; j < i; j++) { const p = g[j]!; if (p.stat === m.stat && p.mul !== undefined && p.mul >= 1) { first = false; break } }
      if (!first) continue
      let sum = 0
      for (let j = i; j < g.length; j++) { const p = g[j]!; if (p.stat === m.stat && p.mul !== undefined && p.mul >= 1) sum += p.mul - 1 }
      out[m.stat] *= 1 + sum
    }
  }
  return out
}

/** Un solo gruppo (vedi applyModGroups). */
export function applyMods(stats: StatBlock, mods: Mod[]): StatBlock {
  return applyModGroups(stats, [mods])
}

/** Fattore moltiplicativo complessivo dei gruppi su una statistica (per gli effetti speciali). */
export function groupFactor(groups: Mod[][], stat: StatKey): number {
  let f = 1
  for (const g of groups) {
    let up = 0
    for (const m of g) {
      if (m.stat !== stat || m.mul === undefined) continue
      if (m.mul < 1) f *= m.mul
      else up += m.mul - 1
    }
    f *= 1 + up
  }
  return f
}

/** Limiti del gioco dopo i mod: elusione ≤ 0,6, critico ≤ 1 (l'eccesso è megacritico), velocità d'attacco ≥ 0,3. */
export function finalizeStats(stats: StatBlock): StatBlock {
  const out: StatBlock = { ...stats, typeBoost: { ...stats.typeBoost } }
  out.evasion = Math.min(0.6, out.evasion)
  out.megaCrit = Math.max(0, Math.min(1, out.critChance - 1))
  out.critChance = Math.min(1, out.critChance)
  out.overheal = Math.min(1, out.overheal)
  out.attackSpeed = Math.max(0.3, out.attackSpeed)
  return out
}

/** Somme dei potenziamenti del Laboratorio al massimo che hanno una statistica. */
export function labMaxStats(data: GameData): Partial<Record<StatKey, number>> {
  const out: Partial<Record<StatKey, number>> = {}
  for (const u of data.lab ?? []) if (u.stat && u.per) out[u.stat] = (out[u.stat] ?? 0) + u.per * u.max
  return out
}

/**
 * Statistiche di base della build, come il gioco: statistiche della LINEA evolutiva (lineStatsMon),
 * crescita max(stadio, Madurez) e, se attivo, Laboratorio. Una build di fine partita non ha evoluzioni in
 * attesa (chi resta com'è cresce con la Madurez). Le vitamine sono un gruppo di mod a parte (vitaminMods).
 */
export function baseStatsFor(build: Build, data: GameData, mon: Mon): StatBlock {
  const extra: Partial<Record<StatKey, number>> = {}
  if (build.labMax) for (const [k, v] of Object.entries(labMaxStats(data)) as [StatKey, number][]) extra[k] = (extra[k] ?? 0) + v
  return computeBaseStats(lineStatsMon(mon), growthStage(build.level, mon.evoStage), extra)
}

/**
 * Ogni livello di vitamina somma la rarità dell'offerta all'accumulo (comune 1; poi 1,2 / 1,45 / 1,75 / 2,1).
 * La rarità è tirata a caso: il motore conta ogni livello a rarità comune (valore minimo garantito), più il
 * guadagno ATTESO della fortuna (luckRarityBonus).
 */
export const VITAMIN_LEVEL_ACC = 1

/** Valori delle rarità delle offerte (gioco): comune, non comune, rara, epica, leggendaria. */
export const RARITY_VALUES = [1, 1.2, 1.45, 1.75, 2.1] as const
/**
 * Valore atteso della rarità di un'offerta (gioco): pesi 70/(1+s), 24(1+0,5s), 5(1+s)² × l(3,10),
 * 0,9(1+s)³ × l(8,18), 0,12(1+s)⁴ × l(14,26), con s = fortuna/100, c = livello + fortuna/8 + (zona − 1) × 12 e
 * l(a,b) = limitato tra 0 e 1 di (c − a)/(b − a).
 */
export function expectedRarity(luck: number, level: number, stage: number): number {
  const sl = Math.max(0, luck) / 100
  const c = level + Math.max(0, luck) / 8 + (stage - 1) * 12
  const l = (a: number, b: number) => Math.min(1, Math.max(0, (c - a) / (b - a)))
  const w = [70 / (1 + sl), 24 * (1 + 0.5 * sl), 5 * (1 + sl) ** 2 * l(3, 10), 0.9 * (1 + sl) ** 3 * l(8, 18), 0.12 * (1 + sl) ** 4 * l(14, 26)]
  const tot = w.reduce((a, x) => a + x, 0)
  return w.reduce((a, x, i) => a + x * RARITY_VALUES[i]!, 0) / tot
}
/**
 * Guadagno atteso della fortuna su un livello di vitamina: media sui livelli 1..ENDGAME_LEVEL di
 * E[rarità | fortuna] − E[rarità | 0], con la zona che sale con il livello (ipotesi del motore: le tre zone
 * divise in parti uguali sui livelli). 0 senza fortuna.
 */
const luckCache = new Map<number, number>()
export function luckRarityBonus(luck: number): number {
  if (!(luck > 0)) return 0
  const hit = luckCache.get(luck)
  if (hit !== undefined) return hit
  if (luckCache.size > 1000) luckCache.clear()
  let sum = 0
  for (let lv = 1; lv <= ENDGAME_LEVEL; lv++) {
    const stage = 1 + Math.floor((lv - 1) * 3 / ENDGAME_LEVEL)
    sum += expectedRarity(luck, lv, stage) - expectedRarity(0, lv, stage)
  }
  luckCache.set(luck, sum / ENDGAME_LEVEL)
  return sum / ENDGAME_LEVEL
}

/** Mod di una vitamina con `levels` livelli, come il gioco: per × acc (add) o 1 + per × acc (mul), più gli extra. */
export function vitaminModsOf(v: VitaminDef, levels: number, accPerLevel = VITAMIN_LEVEL_ACC): Mod[] {
  const acc = levels * accPerLevel
  const r = v.per * acc
  return [v.kind === 'add' ? { stat: v.stat, add: r } : { stat: v.stat, mul: 1 + r }, ...(v.extra ?? []).map(e => ({ stat: e.stat, mul: 1 + e.mul * acc }))]
}

/**
 * Statistiche che il punteggio usa (statistiche del combattimento, della simulazione delle ondate e degli effetti
 * a runtime di runtime.ts). Le altre sono neutre (NEUTRAL_STATS), di economia (ECONOMY_STATS) o non valutate.
 */
export const SCORED_STATS: ReadonlySet<StatKey> = new Set<StatKey>([
  'maxHp', 'regen', 'armor', 'evasion', 'shieldMax', 'moveSpeed', 'damage', 'physical', 'special', 'attackSpeed',
  'projectiles', 'area', 'duration', 'critChance', 'critDamage', 'lifesteal', 'eliteDamage', 'healing', 'superEffective', 'megaCrit',
  // simulazione delle ondate: vita e quantità dei nemici, élite
  'difficulty', 'enemyAmount', 'eliteSpawn',
  // effetti a runtime: spine, stati e loro danno, retroceso, rimbalzi, fortuna (rarità attesa delle vitamine, Dado, Cáliz)
  'thorns', 'statusChance', 'statusDamage', 'flinch', 'bounces', 'luck',
])
/** Statistiche senza effetto sul combattimento simulato: categoria neutra, non conta tra i «non valutati». */
export const NEUTRAL_STATS: Readonly<Partial<Record<StatKey, string>>> = {
  pickupRange: 'raggio di raccolta', extraJumps: 'salti extra', jumpHeight: 'altezza del salto', knockback: 'spinta',
  // il motore assume che i colpi arrivino a segno: la velocità dei proiettili non cambia il danno calcolato
  projSpeed: 'velocità dei proiettili',
}
/** Statistiche di economia: aiutano a completare la build prima (oro → Poké Ball, esperienza → livelli). */
export const ECONOMY_STATS: Readonly<Partial<Record<StatKey, string>>> = { gold: 'Pokédollari', xpGain: 'esperienza' }
/** La fortuna conta anche nell'economia (Poké Ball più economiche): voce di economia in più. */
const LUCK_ECONOMY = 'fortuna: Poké Ball più economiche'
export const NEUTRAL_PREFIX = 'nessun effetto in combattimento'
export const ECONOMY_PREFIX = 'economia: aiuta a completare la build prima'

/** Motivi per i mod di `mods` fuori dal punteggio: non valutati, neutri e di economia (null se non ce ne sono). */
export function statReasons(mods: Mod[]): { unmodeled: string | null; neutral: string | null; economy: string | null } {
  const stats = [...new Set(mods.map(m => m.stat).filter(st => !SCORED_STATS.has(st)))]
  const un = stats.filter(st => !NEUTRAL_STATS[st] && !ECONOMY_STATS[st])
  const neu = stats.flatMap(st => NEUTRAL_STATS[st] ?? [])
  const eco = stats.flatMap(st => ECONOMY_STATS[st] ?? [])
  if (mods.some(m => m.stat === 'luck')) eco.push(LUCK_ECONOMY)
  return {
    unmodeled: un.length ? `statistica non valutata: ${un.join(', ')}` : null,
    neutral: neu.length ? `${NEUTRAL_PREFIX}: ${neu.join(', ')}` : null,
    economy: eco.length ? `${ECONOMY_PREFIX} (${eco.join(', ')})` : null,
  }
}
/** Motivo per i mod di `mods` su statistiche che il punteggio non usa e che potrebbero contare (null se non ce ne sono). */
export function unscoredReason(mods: Mod[]): string | null {
  return statReasons(mods).unmodeled
}

const REASON_CONDITIONAL = 'effetto condizionale non modellato'
const REASON_TICK = 'effetto periodico (tick) non modellato'
const REASON_PARAMS = 'passiva della reliquia con parametri non modellata'
const REASON_RELIC_PASSIVE = 'passiva della reliquia non modellata'
const REASON_NO_EFFECTS = 'Reliquia senza effetti noti: non valutata'
const REASON_UNKNOWN = 'chiave sconosciuta nei dati di gioco'
const REASON_PASSIVE_RUNTIME = 'effetti a runtime della passiva (condizioni, colpi, schivate…) non modellati'
const REASON_DICE = 'Dado Trucado: statistica a caso, non valutata'

const specialByKey = new Map(specialEffects.map(e => [e.key, e]))

interface Source {
  key: string; copies: number; mods: Mod[]; unmodeledReason: string | null; group: 0 | 1 | 2 | 3 | 4 | 5
  /** Strumento a caso (Build.mapPicks[].gifts): copie attese (i mod sono già scalati) e chiave dello strumento. */
  gift?: { weight: number; item: string }
}

/**
 * Gruppi di mod del gioco modellati: 0 strumenti, 1 passiva (con i mod per specie), 2 Reliquie, 3 vitamine,
 * 4 mod temporanei della partita (le benedizioni), 5 ricompilatore di Porygon. Il gioco ne ha altri (potenziamenti
 * temporanei a tempo, alleati, spedizione, Forma Massima): condizionali.
 */
const GROUPS = 6

const blessingByKey = new Map(BLESSINGS.map(b => [b.key, b]))
const porygonByStat = new Map(PORYGON.map(p => [p.stat, p]))
/** Prefissi delle sorgenti delle benedizioni e di Porygon (contributi e categorie). */
export const BLESSING_SOURCE = 'blessing:'
export const PORYGON_SOURCE = 'porygon:'

/**
 * Mod delle benedizioni attese (gioco: gruppo dei mod temporanei; tutti i tratti insieme): per chiave mul = 1 + per
 * × Σe, add = per × Σe. Proiettili: il gioco ne dà un numero intero, il motore arrotonda il numero atteso.
 */
export function blessingModsOf(zones: readonly BlessingZone[] | undefined): { key: string; mods: Mod[] }[] {
  if (!zones?.length) return []
  const tot = new Map<string, number>()
  for (const z of zones) for (const [k, v] of Object.entries(z.keys)) if (v > 0) tot.set(k, (tot.get(k) ?? 0) + v)
  const out: { key: string; mods: Mod[] }[] = []
  for (const [k, v] of tot) {
    const b = blessingByKey.get(k)
    if (!b) continue
    const amt = b.key === 'projectiles' ? Math.round(v) : v
    if (!(amt > 0)) continue
    out.push({ key: k, mods: [b.kind === 'mul' ? { stat: b.stat, mul: 1 + b.per * amt } : { stat: b.stat, add: b.per * amt }] })
  }
  return out
}
/** Valore di una benedizione con moltiplicatore di rarità `e` (gioco): proiettili 1, o 2 da PROJECTILES_DOUBLE_AT. */
export const blessingAmount = (key: string, e: number): number => (key === 'projectiles' ? (e >= PROJECTILES_DOUBLE_AT ? 2 : 1) : e)

/**
 * Mod di Porygon attesi (gioco: gruppo del ricompilatore; guadagno e perdita della scelta): con peso atteso w un
 * mod mul m vale 1 + w × (m − 1), un add a vale w × a.
 */
export function porygonModsOf(zones: readonly BlessingZone[] | undefined): { key: string; mods: Mod[] }[] {
  const out: { key: string; mods: Mod[] }[] = []
  for (const z of zones ?? []) {
    if (!z.porygon) continue
    for (const [side, rec] of [['gain', z.porygon.gain], ['loss', z.porygon.loss]] as const) for (const [stat, w] of Object.entries(rec)) {
      const p = porygonByStat.get(stat as StatKey)
      const m = p?.[side]
      if (!p || !m || !(w > 0)) continue
      out.push({ key: stat, mods: [m.kind === 'mul' ? { stat: p.stat, mul: 1 + w * (m.v - 1) } : { stat: p.stat, add: w * m.v }] })
    }
  }
  return out
}

/** Indici per chiave (a parità di chiave vince il primo, come `Array.find`). Cache per oggetto GameData. */
interface Lookup { items: Map<string, ItemDef>; relics: Map<string, RelicDef>; mons: Map<string, Mon>; passives: Map<string, PassiveDef>; vitamins: Map<string, VitaminDef>; extras: Map<string, SpeciesExtra[]> }
// GameData è trattato come immutabile: le cache per identità non si invalidano.
const lookupCache = new WeakMap<GameData, Lookup>()
function byKey<T extends { key: string }>(xs: T[]): Map<string, T> {
  const m = new Map<string, T>()
  for (const x of xs) if (!m.has(x.key)) m.set(x.key, x)
  return m
}
function lookupOf(data: GameData): Lookup {
  let l = lookupCache.get(data)
  if (!l) {
    const extras = new Map<string, SpeciesExtra[]>()
    for (const e of data.speciesExtras ?? []) extras.set(e.mon, [...(extras.get(e.mon) ?? []), e])
    l = { items: byKey(data.items), relics: byKey(data.relics), mons: byKey(data.mons), passives: byKey(data.passives), vitamins: byKey(data.vitamins ?? []), extras }
    lookupCache.set(data, l)
  }
  return l
}

/**
 * Motivo per cui gli effetti di una Reliquia (senza effetto speciale) non sono del tutto valutati:
 * passiva con parametri; nessun mod (tutto l'effetto è ignoto); passiva descritta (nome o
 * descrizione non vuoti) accanto ai mods. I mods vengono comunque applicati.
 */
function relicReason(r: RelicDef): string | null {
  if (Object.keys(r.params).length > 0) return REASON_PARAMS
  if (r.mods.length === 0) return REASON_NO_EFFECTS
  return r.passiveName.trim() !== '' || r.passiveDesc.trim() !== '' ? REASON_RELIC_PASSIVE : null
}

/**
 * Motivo per cui una passiva (senza effetto speciale) non è del tutto valutata: effetto periodico, effetti a
 * runtime del gioco, oppure nessun effetto valutabile (né mods né bonus di tipo né danno subito).
 */
function passiveReason(p: PassiveDef): string | null {
  if (p.hasTick) return REASON_TICK
  if (p.conditional) return REASON_PASSIVE_RUNTIME
  return p.mods.length === 0 && !p.typeBoost && p.dmgTaken === undefined ? REASON_CONDITIONAL : null
}

export interface CollectedEffects {
  mods: Mod[]
  unmodeled: Unmodeled[]
  /** Effetti senza effetto sul combattimento simulato (categoria neutra: non contano tra i «non valutati»). */
  neutral: Unmodeled[]
  /** Effetti di economia (oro, Poké Ball, esperienza, Reliquie): non contano tra i «non valutati». */
  economy: Unmodeled[]
  /** Sorgenti valutate con un effetto speciale a costanti provvisorie (`SpecialEffect.estimated`) o con una stima del motore. */
  estimatedSources: string[]
  /** Somma dei bonus di tipo (additivi, da applicare con applyTypeBoost). */
  typeBoost: Partial<Record<PkType, number>>
  /** I mod divisi nei gruppi del gioco (strumenti, passiva, Reliquie, vitamine): da applicare con applyModGroups. */
  groups: Mod[][]
  /** Prodotto dei moltiplicatori del danno subito delle passive (es. 0,8). */
  dmgTaken: number
}

/** Somma i bonus di tipo al moltiplicatore (partenza 1). Ritorna un nuovo StatBlock. */
export function applyTypeBoost(stats: StatBlock, boost: Partial<Record<PkType, number>>): StatBlock {
  const out: StatBlock = { ...stats, typeBoost: { ...stats.typeBoost } }
  for (const t of Object.keys(boost) as PkType[]) out.typeBoost[t] = (out.typeBoost[t] ?? 1) + (boost[t] ?? 0)
  return out
}

export function collectEffects(build: Build, data: GameData, objective?: Objective): CollectedEffects {
  build = resolveBuild(build, data)
  const plain: Mod[] = []
  const unmodeled: Unmodeled[] = []
  const neutral: Unmodeled[] = []
  const economy: Unmodeled[] = []
  const estimatedSources: string[] = []
  const sources: Source[] = []
  const ix = lookupOf(data)
  /** Effetto a runtime classificato (data/runtime-effects.ts): voce nella sua categoria; true se classificato. */
  const runtime = (key: string, table: Readonly<Record<string, RuntimeClass>> = RUNTIME_EFFECTS): boolean => {
    const rc = table[key]
    if (!rc) return false
    const what = rc.reason ?? rc.note
    if (rc.kind === 'unmodeled') unmodeled.push({ source: key, reason: what })
    else if (rc.kind === 'neutral') neutral.push({ source: key, reason: `${NEUTRAL_PREFIX}: ${what}` })
    else if (rc.kind === 'economy') economy.push({ source: key, reason: `${ECONOMY_PREFIX}: ${rc.note}` })
    else if (rc.kind === 'estimate' && !estimatedSources.includes(key)) estimatedSources.push(key)
    if (rc.rest) unmodeled.push({ source: key, reason: rc.rest })
    return true
  }

  let itemDmgTaken = 1
  for (const [key, copies] of Object.entries(build.items)) {
    if (copies <= 0) continue
    const item = ix.items.get(key)
    if (!item) { unmodeled.push({ source: key, reason: REASON_UNKNOWN }); continue }
    const classified = runtime(key)
    sources.push({ key, copies, mods: item.mods, unmodeledReason: !classified && item.mods.length === 0 ? REASON_CONDITIONAL : null, group: 0 })
    const taken = specialByKey.get(key)?.dmgTaken
    if (taken !== undefined) itemDmgTaken *= taken
  }
  for (const key of build.relics) {
    const relic = ix.relics.get(key)
    if (!relic) { unmodeled.push({ source: key, reason: REASON_UNKNOWN }); continue }
    const classified = runtime(key)
    sources.push({ key, copies: 1, mods: relic.mods, unmodeledReason: classified ? null : relicReason(relic), group: 2 })
  }
  // strumenti a caso (copie attese): statistiche ed effetti fissi × probabilità
  for (const [key, w0] of Object.entries(giftsOf(build))) {
    const item = ix.items.get(key)
    // al più le copie che mancano al massimo dello strumento
    const w = item ? Math.min(w0, Math.max(0, item.max - (build.items[key] ?? 0))) : 0
    if (!item || !(w > 0)) continue
    sources.push({ key: MAP_SOURCE + 'strumento:' + key, copies: 1, mods: item.mods.map(m => repeatMod(m, w)), unmodeledReason: null, group: 0, gift: { weight: w, item: key } })
    const taken = specialByKey.get(key)?.dmgTaken
    if (taken !== undefined) itemDmgTaken *= taken ** w
  }
  const mon = ix.mons.get(build.monKey)
  if (!mon) unmodeled.push({ source: build.monKey, reason: REASON_UNKNOWN })
  const typeBoost: Partial<Record<PkType, number>> = {}
  let dmgTaken = itemDmgTaken
  if (mon?.passive) {
    const passive = ix.passives.get(mon.passive)
    if (!passive) unmodeled.push({ source: mon.passive, reason: REASON_UNKNOWN })
    else {
      // Gruppo della passiva (gioco): i suoi mods più quelli legati alla specie (forme di Johto, passiva + specie).
      const extras = (ix.extras.get(mon.key) ?? []).filter(e => !e.passive || e.passive === passive.key)
      // col meteo (weather.ts): mod attesi sulle quote della mappa; i mod per specie «con la pioggia» idem
      const sky = mapWeather(data, build, mon)
      const mods = [...passive.mods, ...extras.flatMap(e => e.mods), ...weatherPassiveMods(passive.key, sky),
        ...(shareOf(sky, 'rain') > 0 ? extras.flatMap(e => (e.rain ?? []).map(m => scaleMod(m, shareOf(sky, 'rain')))) : [])]
      // effetti a runtime della passiva: data/passive-runtime.ts (valutati in passives.ts)
      const classified = runtime(passive.key, PASSIVE_RUNTIME)
      sources.push({ key: passive.key, copies: 1, mods, unmodeledReason: classified ? null : passiveReason(passive), group: 1 })
      for (const t of Object.keys(passive.typeBoost ?? {}) as PkType[]) typeBoost[t] = (typeBoost[t] ?? 0) + (passive.typeBoost![t] ?? 0)
      if (passive.dmgTaken !== undefined) dmgTaken *= passive.dmgTaken
    }
  } else if (mon) {
    // Senza passiva i mod per specie (non legati a una passiva) valgono comunque.
    const extras = (ix.extras.get(mon.key) ?? []).filter(e => !e.passive)
    if (extras.length) sources.push({ key: mon.key, copies: 1, mods: extras.flatMap(e => e.mods), unmodeledReason: null, group: 1 })
  }
  // Benedizioni (mod temporanei della partita) e Porygon (ricompilatore): gruppi a parte del gioco.
  const blessZones = [...(build.blessings ?? []), ...domeZones(build.mapPicks)]
  for (const b of blessingModsOf(blessZones)) sources.push({ key: BLESSING_SOURCE + b.key, copies: 1, mods: b.mods, unmodeledReason: null, group: 4 })
  // Elementi della mappa (Gengar, altare maledetto, Poké Ball maledette, fossile): stesso gruppo dei mod temporanei.
  for (const m of mapModsOf(build.mapPicks)) sources.push({ key: MAP_SOURCE + m.key, copies: 1, mods: m.mods, unmodeledReason: null, group: 4 })
  const pory = new Map<string, Mod[]>()
  for (const p of porygonModsOf(build.blessings)) pory.set(p.key, [...(pory.get(p.key) ?? []), ...p.mods])
  for (const [k, mods] of pory) sources.push({ key: PORYGON_SOURCE + k, copies: 1, mods, unmodeledReason: null, group: 5 })
  const groups: Mod[][] = Array.from({ length: GROUPS }, () => [])
  const push = (s: Source) => { for (let i = 0; i < s.copies; i++) { plain.push(...s.mods); groups[s.group].push(...s.mods) } }
  for (const s of sources) push(s)
  // Fortuna (dai gruppi senza vitamine): guadagno atteso sulla rarità di ogni livello di vitamina (stima).
  const luck = mon ? finalizeStats(applyModGroups(baseStatsFor(build, data, mon), groups)).luck : 0
  const bonus = luckRarityBonus(luck)
  for (const [key, levels] of Object.entries(build.vitamins)) {
    if (!(levels > 0)) continue
    const src = `vitamin:${key}`
    const v = ix.vitamins.get(key)
    if (!v) { unmodeled.push({ source: src, reason: REASON_UNKNOWN }); continue }
    if (v.dice) { unmodeled.push({ source: src, reason: REASON_DICE }); continue }
    const vs: Source = { key: src, copies: 1, mods: vitaminModsOf(v, levels, VITAMIN_LEVEL_ACC + bonus), unmodeledReason: null, group: 3 }
    sources.push(vs); push(vs)
    if (bonus > 0 && !estimatedSources.includes(src)) estimatedSources.push(src)
  }

  const stats = mon ? finalizeStats(applyModGroups(baseStatsFor(build, data, mon), groups)) : null
  const special: Mod[] = []

  for (const s of sources) {
    if (s.gift) {
      // strumento a caso: solo i suoi effetti fissi (bonus di tipo, delta di statistiche) × copie attese
      const effect = specialByKey.get(s.gift.item), w = s.gift.weight
      if (!effect || !stats) continue
      const ctx: EffectCtx = { stats, build, data, copies: 1, objective }
      if (effect.typeBoost) {
        const tb = effect.typeBoost(ctx)
        for (const t of Object.keys(tb) as PkType[]) typeBoost[t] = (typeBoost[t] ?? 0) + (tb[t] ?? 0) * w
      }
      if (!effect.evaluate || effect.inapplicable?.(ctx)) continue
      const deltas = effect.evaluate(ctx)
      for (const stat of Object.keys(deltas) as StatKey[]) {
        const m = groupFactor(groups, stat)
        if (m !== 0) special.push({ stat, add: (deltas[stat] ?? 0) * w / m })
      }
      continue
    }
    const why3 = statReasons(s.mods)
    if (why3.unmodeled) unmodeled.push({ source: s.key, reason: why3.unmodeled })
    if (why3.neutral) neutral.push({ source: s.key, reason: why3.neutral })
    if (why3.economy) economy.push({ source: s.key, reason: why3.economy })
    const effect = specialByKey.get(s.key)
    if (!effect) {
      if (s.unmodeledReason) unmodeled.push({ source: s.key, reason: s.unmodeledReason })
      continue
    }
    if (effect.typeBoost && stats) {
      const ctx: EffectCtx = { stats, build, data, copies: s.copies, objective }
      const tb = effect.typeBoost(ctx)
      for (const t of Object.keys(tb) as PkType[]) typeBoost[t] = (typeBoost[t] ?? 0) + (tb[t] ?? 0)
      if (!effect.evaluate) continue
    }
    if (!effect.evaluate) { if (!RUNTIME_EFFECTS[s.key]) unmodeled.push({ source: s.key, reason: effect.reason ?? s.unmodeledReason ?? REASON_CONDITIONAL }); continue }
    if (!stats) { unmodeled.push({ source: s.key, reason: 'Pokémon sconosciuto: statistiche non calcolabili' }); continue }
    const ctx: EffectCtx = { stats, build, data, copies: s.copies, objective }
    const why = effect.inapplicable?.(ctx)
    if (why) { unmodeled.push({ source: s.key, reason: why }); continue }
    const deltas = effect.evaluate(ctx)
    // Gli add vengono prima dei mul: dividere per M (fattore dei gruppi sulla stat) rende il
    // risultato finale esattamente S + delta.
    const blocked: StatKey[] = []
    const emitted: Mod[] = []
    for (const stat of Object.keys(deltas) as StatKey[]) {
      const m = groupFactor(groups, stat)
      if (m === 0) blocked.push(stat)
      else emitted.push({ stat, add: (deltas[stat] ?? 0) / m })
    }
    if (blocked.length) { unmodeled.push({ source: s.key, reason: `moltiplicatore nullo su ${blocked.join(', ')}: effetto non valutabile` }); continue }
    special.push(...emitted)
    if (effect.estimated && !estimatedSources.includes(s.key)) estimatedSources.push(s.key)
  }

  groups[0].push(...special)
  return { mods: [...plain, ...special], unmodeled, neutral, economy, estimatedSources, typeBoost, groups, dmgTaken }
}
