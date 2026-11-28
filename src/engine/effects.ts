import { specialEffects } from '../../data/special-effects'
import { computeBaseStats, growthStage, lineStatsMon } from './stats'
import type { Build, GameData, ItemDef, Mod, Mon, Objective, PassiveDef, PkType, RelicDef, SpeciesExtra, StatBlock, StatKey, VitaminDef } from './types'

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
 * La rarità è tirata a caso: il motore conta ogni livello a rarità comune (valore minimo garantito).
 */
export const VITAMIN_LEVEL_ACC = 1

/** Mod di una vitamina con `levels` livelli, come il gioco: per × acc (add) o 1 + per × acc (mul), più gli extra. */
export function vitaminModsOf(v: VitaminDef, levels: number): Mod[] {
  const acc = levels * VITAMIN_LEVEL_ACC
  const r = v.per * acc
  return [v.kind === 'add' ? { stat: v.stat, add: r } : { stat: v.stat, mul: 1 + r }, ...(v.extra ?? []).map(e => ({ stat: e.stat, mul: 1 + e.mul * acc }))]
}

/**
 * Statistiche che il punteggio usa. Un mod su un'altra statistica (oro, esperienza, fortuna, stati,
 * difficoltà, …) non cambia il punteggio: la sorgente lo dichiara come "non valutato" invece di contarlo 0.
 */
export const SCORED_STATS: ReadonlySet<StatKey> = new Set<StatKey>([
  'maxHp', 'regen', 'armor', 'evasion', 'shieldMax', 'moveSpeed', 'damage', 'physical', 'special', 'attackSpeed',
  'projectiles', 'area', 'duration', 'critChance', 'critDamage', 'lifesteal', 'eliteDamage', 'healing', 'superEffective', 'megaCrit',
])
/** Motivo per i mod di `mods` su statistiche che il punteggio non usa (null se non ce ne sono). */
export function unscoredReason(mods: Mod[]): string | null {
  const stats = [...new Set(mods.map(m => m.stat).filter(st => !SCORED_STATS.has(st)))]
  return stats.length ? `statistica non valutata: ${stats.join(', ')}` : null
}

const REASON_CONDITIONAL = 'effetto condizionale non modellato'
const REASON_TICK = 'effetto periodico (tick) non modellato'
const REASON_PARAMS = 'passiva della reliquia con parametri non modellata'
const REASON_RELIC_PASSIVE = 'passiva della reliquia non modellata'
const REASON_NO_EFFECTS = 'Reliquia senza effetti noti: non valutata'
const REASON_UNKNOWN = 'chiave sconosciuta nei dati di gioco'
const REASON_PASSIVE_RUNTIME = 'effetti a runtime della passiva (condizioni, colpi, schivate…) non modellati'
const REASON_RAIN = 'bonus con la pioggia non valutato'
const REASON_DICE = 'Dado Trucado: statistica a caso, non valutata'

const specialByKey = new Map(specialEffects.map(e => [e.key, e]))

interface Source { key: string; copies: number; mods: Mod[]; unmodeledReason: string | null; group: 0 | 1 | 2 | 3 }

/**
 * Gruppi di mod del gioco modellati: 0 strumenti, 1 passiva (con i mod per specie), 2 Reliquie, 3 vitamine.
 * Il gioco ne ha altri (potenziamenti temporanei, alleati, spedizione, Forma Massima): condizionali.
 */
const GROUPS = 4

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
  /** Sorgenti valutate con un effetto speciale a costanti provvisorie (`SpecialEffect.estimated`). */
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
  const plain: Mod[] = []
  const unmodeled: Unmodeled[] = []
  const estimatedSources: string[] = []
  const sources: Source[] = []
  const ix = lookupOf(data)

  let itemDmgTaken = 1
  for (const [key, copies] of Object.entries(build.items)) {
    if (copies <= 0) continue
    const item = ix.items.get(key)
    if (!item) { unmodeled.push({ source: key, reason: REASON_UNKNOWN }); continue }
    sources.push({ key, copies, mods: item.mods, unmodeledReason: item.mods.length === 0 ? REASON_CONDITIONAL : null, group: 0 })
    const taken = specialByKey.get(key)?.dmgTaken
    if (taken !== undefined) itemDmgTaken *= taken
  }
  for (const key of build.relics) {
    const relic = ix.relics.get(key)
    if (!relic) { unmodeled.push({ source: key, reason: REASON_UNKNOWN }); continue }
    sources.push({ key, copies: 1, mods: relic.mods, unmodeledReason: relicReason(relic), group: 2 })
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
      const mods = [...passive.mods, ...extras.flatMap(e => e.mods)]
      sources.push({ key: passive.key, copies: 1, mods, unmodeledReason: passiveReason(passive), group: 1 })
      if (extras.some(e => e.rain?.length)) unmodeled.push({ source: passive.key, reason: REASON_RAIN })
      for (const t of Object.keys(passive.typeBoost ?? {}) as PkType[]) typeBoost[t] = (typeBoost[t] ?? 0) + (passive.typeBoost![t] ?? 0)
      if (passive.dmgTaken !== undefined) dmgTaken *= passive.dmgTaken
    }
  } else if (mon) {
    // Senza passiva i mod per specie (non legati a una passiva) valgono comunque.
    const extras = (ix.extras.get(mon.key) ?? []).filter(e => !e.passive)
    if (extras.length) sources.push({ key: mon.key, copies: 1, mods: extras.flatMap(e => e.mods), unmodeledReason: null, group: 1 })
  }
  for (const [key, levels] of Object.entries(build.vitamins)) {
    if (!(levels > 0)) continue
    const src = `vitamin:${key}`
    const v = ix.vitamins.get(key)
    if (!v) { unmodeled.push({ source: src, reason: REASON_UNKNOWN }); continue }
    if (v.dice) { unmodeled.push({ source: src, reason: REASON_DICE }); continue }
    sources.push({ key: src, copies: 1, mods: vitaminModsOf(v, levels), unmodeledReason: null, group: 3 })
  }

  const groups: Mod[][] = Array.from({ length: GROUPS }, () => [])
  for (const s of sources) for (let i = 0; i < s.copies; i++) { plain.push(...s.mods); groups[s.group].push(...s.mods) }

  const stats = mon ? finalizeStats(applyModGroups(baseStatsFor(build, data, mon), groups)) : null
  const special: Mod[] = []

  for (const s of sources) {
    const unscored = unscoredReason(s.mods)
    if (unscored) unmodeled.push({ source: s.key, reason: unscored })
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
    if (!effect.evaluate) { unmodeled.push({ source: s.key, reason: effect.reason ?? s.unmodeledReason ?? REASON_CONDITIONAL }); continue }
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
  return { mods: [...plain, ...special], unmodeled, estimatedSources, typeBoost, groups, dmgTaken }
}
