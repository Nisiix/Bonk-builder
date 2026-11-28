import { specialEffects } from '../../data/special-effects'
import { computeBaseStats } from './stats'
import type { Build, GameData, ItemDef, Mod, Mon, Objective, PassiveDef, PkType, RelicDef, StatBlock, StatKey } from './types'

export interface EffectCtx {
  /** Statistiche dopo base + vitamine + tutti i mod semplici (strumenti × copie, reliquie, passiva). */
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
}

export interface Unmodeled { source: string; reason: string }

/** Prima tutti gli `add`, poi tutti i `mul`. Ritorna un nuovo StatBlock. */
export function applyMods(stats: StatBlock, mods: Mod[]): StatBlock {
  const out: StatBlock = { ...stats, typeBoost: { ...stats.typeBoost } }
  for (const m of mods) if (m.add !== undefined) out[m.stat] += m.add
  for (const m of mods) if (m.mul !== undefined) out[m.stat] *= m.mul
  return out
}

const REASON_CONDITIONAL = 'effetto condizionale non modellato'
const REASON_TICK = 'effetto periodico (tick) non modellato'
const REASON_PARAMS = 'passiva della reliquia con parametri non modellata'
const REASON_RELIC_PASSIVE = 'passiva della reliquia non modellata'
const REASON_NO_EFFECTS = 'Reliquia senza effetti noti: non valutata'
const REASON_UNKNOWN = 'chiave sconosciuta nei dati di gioco'

const specialByKey = new Map(specialEffects.map(e => [e.key, e]))

interface Source { key: string; copies: number; mods: Mod[]; unmodeledReason: string | null }

/** Indici per chiave (a parità di chiave vince il primo, come `Array.find`). Cache per oggetto GameData. */
interface Lookup { items: Map<string, ItemDef>; relics: Map<string, RelicDef>; mons: Map<string, Mon>; passives: Map<string, PassiveDef> }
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
    l = { items: byKey(data.items), relics: byKey(data.relics), mons: byKey(data.mons), passives: byKey(data.passives) }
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

/** Una passiva del Pokémon (senza effetto speciale) senza mods né tick è un effetto condizionale. */
function passiveReason(p: PassiveDef): string | null {
  if (p.hasTick) return REASON_TICK
  return p.mods.length === 0 ? REASON_CONDITIONAL : null
}

export interface CollectedEffects {
  mods: Mod[]
  unmodeled: Unmodeled[]
  /** Sorgenti valutate con un effetto speciale a costanti provvisorie (`SpecialEffect.estimated`). */
  estimatedSources: string[]
  /** Somma dei bonus di tipo (additivi, da applicare con applyTypeBoost). */
  typeBoost: Partial<Record<PkType, number>>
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

  for (const [key, copies] of Object.entries(build.items)) {
    if (copies <= 0) continue
    const item = ix.items.get(key)
    if (!item) { unmodeled.push({ source: key, reason: REASON_UNKNOWN }); continue }
    sources.push({ key, copies, mods: item.mods, unmodeledReason: item.mods.length === 0 ? REASON_CONDITIONAL : null })
  }
  for (const key of build.relics) {
    const relic = ix.relics.get(key)
    if (!relic) { unmodeled.push({ source: key, reason: REASON_UNKNOWN }); continue }
    sources.push({ key, copies: 1, mods: relic.mods, unmodeledReason: relicReason(relic) })
  }
  const mon = ix.mons.get(build.monKey)
  if (!mon) unmodeled.push({ source: build.monKey, reason: REASON_UNKNOWN })
  if (mon?.passive) {
    const passive = ix.passives.get(mon.passive)
    if (!passive) unmodeled.push({ source: mon.passive, reason: REASON_UNKNOWN })
    else sources.push({ key: passive.key, copies: 1, mods: passive.mods, unmodeledReason: passiveReason(passive) })
  }

  for (const s of sources) for (let i = 0; i < s.copies; i++) plain.push(...s.mods)

  const stats = mon ? applyMods(computeBaseStats(mon, build.level, build.vitamins), plain) : null
  const special: Mod[] = []
  const typeBoost: Partial<Record<PkType, number>> = {}

  for (const s of sources) {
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
    // applyMods somma gli add prima dei mul: dividere per M (prodotto dei mul semplici sulla stat)
    // rende il risultato finale esattamente S + delta.
    const blocked: StatKey[] = []
    const emitted: Mod[] = []
    for (const stat of Object.keys(deltas) as StatKey[]) {
      const m = plain.reduce((acc, mod) => (mod.stat === stat && mod.mul !== undefined ? acc * mod.mul : acc), 1)
      if (m === 0) blocked.push(stat)
      else emitted.push({ stat, add: (deltas[stat] ?? 0) / m })
    }
    if (blocked.length) { unmodeled.push({ source: s.key, reason: `moltiplicatore nullo su ${blocked.join(', ')}: effetto non valutabile` }); continue }
    special.push(...emitted)
    if (effect.estimated && !estimatedSources.includes(s.key)) estimatedSources.push(s.key)
  }

  return { mods: [...plain, ...special], unmodeled, estimatedSources, typeBoost }
}
