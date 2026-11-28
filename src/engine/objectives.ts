import { applyModGroups, applyTypeBoost, baseStatsFor, collectEffects, finalizeStats } from './effects'
import type { Unmodeled } from './effects'
import {
  ARMOR_IS_ESTIMATED, FUSION_IS_ESTIMATED, UNION_BONUS_UNMODELED,
  armorReduction, effectiveHp, fusionDps, incomingTypeFactor, moveDps, resolveFusion, unionMoveDps,
} from './combat'
import type { DpsCtx, EnemyMix } from './combat'
import { translate } from './i18n'
import type { Build, FusionDef, GameData, MoveDef, Objective, StatBlock, StatKey } from './types'

export interface ScoreBreakdown {
  total: number
  axes: { dps: number; ehp: number; clear: number }
  contributions: { source: string; label: string; delta: number }[]
  unmodeled: { source: string; reason: string }[]
  /** Formule globali stimate: fusioni (se la build ha Unioni) e armatura (se ARMOR_IS_ESTIMATED). */
  estimated: boolean
  /** Sorgenti il cui effetto speciale usa costanti provvisorie: il loro guadagno è una stima. */
  estimatedSources: string[]
}

export const OBJECTIVE_WEIGHTS: Record<Objective, { dps: number; ehp: number; clear: number }> = {
  survival: { dps: 0.25, ehp: 0.6, clear: 0.15 },
  speed: { dps: 0.3, ehp: 0.15, clear: 0.55 },
  damage: { dps: 0.8, ehp: 0.15, clear: 0.05 },
}

export const LEADERBOARD_MODE: Record<Objective, string[]> = {
  survival: ['endless'],
  speed: ['time'],
  damage: ['kills', 'bossrush'],
}

const WINDOW_SECONDS = 60

/** Nemici di una mappa con i loro tipi e pesi normalizzati (cache per GameData e mappa). */
const mixCache = new WeakMap<GameData, Map<string, EnemyMix[] | null>>()
export function enemyMixOf(data: GameData, mapKey: string): EnemyMix[] | null {
  let byMap = mixCache.get(data)
  if (!byMap) { byMap = new Map(); mixCache.set(data, byMap) }
  if (byMap.has(mapKey)) return byMap.get(mapKey)!
  const map = data.maps?.find(m => m.key === mapKey)
  let mix: EnemyMix[] | null = null
  if (map) {
    const mons = indexOf(data).mons
    const list = map.enemies.flatMap(e => { const m = mons.get(e.mon); return m && e.w > 0 ? [{ types: [...m.types], w: e.w }] : [] })
    const total = list.reduce((a, e) => a + e.w, 0)
    mix = total > 0 ? list.map(e => ({ types: e.types, w: e.w / total })) : null
  }
  byMap.set(mapKey, mix)
  return mix
}

interface Index { moves: Map<string, MoveDef>; mons: Map<string, GameData['mons'][number]> }
// GameData (e le sue liste) è trattato come immutabile: le cache per identità non si invalidano.
const indexCache = new WeakMap<GameData, Index>()
function indexOf(data: GameData): Index {
  let ix = indexCache.get(data)
  if (!ix) {
    ix = { moves: new Map(data.moves.map(m => [m.key, m])), mons: new Map(data.mons.map(m => [m.key, m])) }
    indexCache.set(data, ix)
  }
  return ix
}

/** resolveFusion è pura in (a, b, fusions): cache per identità degli oggetti, quindi esatta. */
const fusionCache = new WeakMap<FusionDef[], WeakMap<MoveDef, Map<MoveDef, FusionDef>>>()
function cachedFusion(a: MoveDef, b: MoveDef, fusions: FusionDef[]): FusionDef {
  let byA = fusionCache.get(fusions)
  if (!byA) { byA = new WeakMap(); fusionCache.set(fusions, byA) }
  let byB = byA.get(a)
  if (!byB) { byB = new Map(); byA.set(a, byB) }
  let f = byB.get(b)
  if (!f) { f = resolveFusion(a, b, fusions); byB.set(b, f) }
  return f
}

interface Computed { total: number; axes: { dps: number; ehp: number; clear: number }; unmodeled: Unmodeled[]; estimatedSources: string[] }

function compute(build: Build, data: GameData, objective: Objective): Computed {
  const ix = indexOf(data)
  const unmodeled: Unmodeled[] = []
  const mon = ix.mons.get(build.monKey)
  const effects = collectEffects(build, data, objective)
  unmodeled.push(...effects.unmodeled)
  const { estimatedSources } = effects
  const axes = { dps: 0, ehp: 0, clear: 0 }
  if (!mon) {
    return { total: sumLog(axes, objective), axes, unmodeled, estimatedSources }
  }
  const stats = applyTypeBoost(finalizeStats(applyModGroups(baseStatsFor(build, data, mon), effects.groups)), effects.typeBoost)
  const mix = build.map ? enemyMixOf(data, build.map) : null
  if (build.map && !mix) unmodeled.push({ source: build.map, reason: 'mappa sconosciuta nei dati di gioco: nemico neutro' })
  const ctx: DpsCtx = {
    typeChart: data.typeChart, monTypes: mon.types, adaptability: mon.passive === 'adaptability',
    ...(mix ? { enemyMix: mix } : {}),
  }

  // Unioni valutabili: entrambe le mosse note e presenti nella build.
  const valid: { a: MoveDef; b: MoveDef; key: string }[] = []
  const inUnion = new Set<string>()
  for (const [ka, kb] of build.unions) {
    const key = `${ka}+${kb}`
    const a = ix.moves.get(ka), b = ix.moves.get(kb)
    if (!a || !b) unmodeled.push({ source: key, reason: 'Unione con mossa sconosciuta nei dati di gioco: non valutata' })
    else if (!build.moves.includes(ka) || !build.moves.includes(kb)) unmodeled.push({ source: key, reason: 'Unione con mosse non presenti nella build: non valutata' })
    else { valid.push({ a, b, key }); inUnion.add(ka); inUnion.add(kb) }
    unmodeled.push({ source: key, reason: UNION_BONUS_UNMODELED })
  }

  let dps = 0
  for (const k of build.moves) {
    const m = ix.moves.get(k)
    if (!m) { unmodeled.push({ source: k, reason: 'mossa sconosciuta nei dati di gioco: non valutata' }); continue }
    dps += inUnion.has(k) ? unionMoveDps(m, stats, ctx) : moveDps(m, stats, ctx)
  }
  for (const u of valid) dps += fusionDps(cachedFusion(u.a, u.b, data.fusions), u.a, u.b, stats, ctx)

  axes.dps = dps
  const incoming = mix ? incomingTypeFactor(mon.types, mix, data.typeChart) : 1
  axes.ehp = effectiveHp(stats, armorReduction) / incoming + stats.regen * WINDOW_SECONDS + stats.lifesteal * dps * WINDOW_SECONDS
  axes.clear = dps * stats.area * stats.moveSpeed * Math.sqrt(stats.pickupRange / 6)
  return { total: sumLog(axes, objective), axes, unmodeled, estimatedSources }
}

function sumLog(axes: { dps: number; ehp: number; clear: number }, objective: Objective): number {
  const w = OBJECTIVE_WEIGHTS[objective]
  const ln = (x: number) => Math.log(Math.max(x, 1e-6))
  return w.dps * ln(axes.dps) + w.ehp * ln(axes.ehp) + w.clear * ln(axes.clear)
}

/** Punteggio totale senza contributi: veloce, per le ricerche (Task 7). */
export function scoreTotal(build: Build, data: GameData, objective: Objective): number {
  return compute(build, data, objective).total
}

/** Punteggio totale ed effetti non valutati, senza contributi (per l'ottimizzatore). */
export function scoreWithUnmodeled(build: Build, data: GameData, objective: Objective): { total: number; unmodeled: Unmodeled[] } {
  const c = compute(build, data, objective)
  return { total: c.total, unmodeled: c.unmodeled }
}

/** Assi (dps, ehp, clear) senza contributi. */
export function scoreAxes(build: Build, data: GameData, objective: Objective): { dps: number; ehp: number; clear: number } {
  return compute(build, data, objective).axes
}

export function evaluate(build: Build, data: GameData, objective: Objective): ScoreBreakdown {
  const full = compute(build, data, objective)
  const dict = data.dict ?? {}
  const name = (es: string) => translate(es, dict).text
  const ix = indexOf(data)
  const without = (b: Build, d: GameData = data) => full.total - compute(b, d, objective).total

  const contributions: ScoreBreakdown['contributions'] = []
  for (const k of new Set(build.moves)) {
    const m = ix.moves.get(k)
    contributions.push({
      source: k, label: `Mossa: ${m ? name(m.name) : k}`,
      delta: without({ ...build, moves: build.moves.filter(x => x !== k), unions: build.unions.filter(u => !u.includes(k)) }),
    })
  }
  for (const u of build.unions) {
    const key = `${u[0]}+${u[1]}`
    const a = ix.moves.get(u[0]), b = ix.moves.get(u[1])
    let label = `Unione: ${a ? name(a.name) : u[0]} + ${b ? name(b.name) : u[1]}`
    if (a && b) label += ` → ${name(resolveFusion(a, b, data.fusions).name)}`
    contributions.push({ source: key, label, delta: without({ ...build, unions: build.unions.filter(x => x !== u) }) })
  }
  for (const [k, n] of Object.entries(build.items)) {
    if (n <= 0) continue
    const it = data.items.find(i => i.key === k)
    const { [k]: _removed, ...rest } = build.items
    contributions.push({ source: k, label: `Strumento: ${it ? name(it.name) : k}`, delta: without({ ...build, items: rest }) })
  }
  for (const k of new Set(build.relics)) {
    const r = data.relics.find(x => x.key === k)
    contributions.push({ source: k, label: `Reliquia: ${r ? name(r.name) : k}`, delta: without({ ...build, relics: build.relics.filter(x => x !== k) }) })
  }
  const mon = ix.mons.get(build.monKey)
  if (mon?.passive) {
    const p = data.passives.find(x => x.key === mon.passive)
    const noPassive: GameData = { ...data, mons: data.mons.map(m => (m.key === mon.key ? { ...m, passive: undefined } : m)) }
    contributions.push({ source: mon.passive, label: `Passiva: ${p ? name(p.name) : mon.passive}`, delta: without(build, noPassive) })
  }
  for (const stat of Object.keys(build.vitamins) as StatKey[]) {
    if (!build.vitamins[stat]) continue
    const { [stat]: _removed, ...rest } = build.vitamins
    contributions.push({ source: `vitamin:${stat}`, label: `Vitamina: ${stat}`, delta: without({ ...build, vitamins: rest }) })
  }
  contributions.sort((x, y) => y.delta - x.delta || (x.source < y.source ? -1 : x.source > y.source ? 1 : 0))

  return {
    total: full.total,
    axes: full.axes,
    contributions,
    unmodeled: full.unmodeled,
    estimated: ARMOR_IS_ESTIMATED || (build.unions.length > 0 && FUSION_IS_ESTIMATED),
    estimatedSources: full.estimatedSources,
  }
}

/** Statistiche finali della build (base + Laboratorio + vitamine, strumenti, passiva, Reliquie), per la scheda. */
export function buildStats(build: Build, data: GameData, objective: Objective): StatBlock | null {
  const mon = indexOf(data).mons.get(build.monKey)
  if (!mon) return null
  const effects = collectEffects(build, data, objective)
  return applyTypeBoost(finalizeStats(applyModGroups(baseStatsFor(build, data, mon), effects.groups)), effects.typeBoost)
}
