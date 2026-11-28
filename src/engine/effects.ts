import { specialEffects } from '../../data/special-effects'
import { computeBaseStats } from './stats'
import type { Build, GameData, Mod, Objective, StatBlock, StatKey } from './types'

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
  /** Motivo fisso per un effetto noto ma non modellabile. */
  reason?: string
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
const REASON_UNKNOWN = 'chiave sconosciuta nei dati di gioco'

const specialByKey = new Map(specialEffects.map(e => [e.key, e]))

interface Source { key: string; copies: number; mods: Mod[]; unmodeledReason: string | null }

export function collectEffects(build: Build, data: GameData, objective?: Objective): { mods: Mod[]; unmodeled: Unmodeled[] } {
  const plain: Mod[] = []
  const unmodeled: Unmodeled[] = []
  const sources: Source[] = []

  for (const [key, copies] of Object.entries(build.items)) {
    if (copies <= 0) continue
    const item = data.items.find(i => i.key === key)
    if (!item) { unmodeled.push({ source: key, reason: REASON_UNKNOWN }); continue }
    sources.push({ key, copies, mods: item.mods, unmodeledReason: item.mods.length === 0 ? REASON_CONDITIONAL : null })
  }
  for (const key of build.relics) {
    const relic = data.relics.find(r => r.key === key)
    if (!relic) { unmodeled.push({ source: key, reason: REASON_UNKNOWN }); continue }
    sources.push({ key, copies: 1, mods: relic.mods, unmodeledReason: Object.keys(relic.params).length > 0 || relic.mods.length === 0 ? REASON_PARAMS : null })
  }
  const mon = data.mons.find(m => m.key === build.monKey)
  if (!mon) unmodeled.push({ source: build.monKey, reason: REASON_UNKNOWN })
  if (mon?.passive) {
    const passive = data.passives.find(p => p.key === mon.passive)
    if (!passive) unmodeled.push({ source: mon.passive, reason: REASON_UNKNOWN })
    else sources.push({ key: passive.key, copies: 1, mods: passive.mods, unmodeledReason: passive.hasTick ? REASON_TICK : null })
  }

  for (const s of sources) for (let i = 0; i < s.copies; i++) plain.push(...s.mods)

  const stats = mon ? applyMods(computeBaseStats(mon, build.level, build.vitamins), plain) : null
  const special: Mod[] = []

  for (const s of sources) {
    const effect = specialByKey.get(s.key)
    if (!effect) {
      if (s.unmodeledReason) unmodeled.push({ source: s.key, reason: s.unmodeledReason })
      continue
    }
    if (!effect.evaluate) { unmodeled.push({ source: s.key, reason: effect.reason ?? s.unmodeledReason ?? REASON_CONDITIONAL }); continue }
    if (!stats) { unmodeled.push({ source: s.key, reason: 'Pokémon sconosciuto: statistiche non calcolabili' }); continue }
    const ctx: EffectCtx = { stats, build, data, copies: s.copies, objective }
    const why = effect.inapplicable?.(ctx)
    if (why) { unmodeled.push({ source: s.key, reason: why }); continue }
    const deltas = effect.evaluate(ctx)
    for (const stat of Object.keys(deltas) as StatKey[]) special.push({ stat, add: deltas[stat] })
  }

  return { mods: [...plain, ...special], unmodeled }
}
