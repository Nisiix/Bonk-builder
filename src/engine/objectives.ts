import { applyModGroups, applyTypeBoost, baseStatsFor, collectEffects, finalizeStats } from './effects'
import type { Unmodeled } from './effects'
import {
  ARCH_DPS_ESTIMATED, ARCH_UNMODELED, ARCH_UNMODELED_REASON, ARMOR_IS_ESTIMATED, FUSION_IS_ESTIMATED,
  damageTakenFraction, fusionCooldown, fusionDps, hitsPerUse, incomingTypeFactor, moveCooldown, moveDps, resolveFusion,
} from './combat'
import type { DpsCtx, EnemyMix } from './combat'
import { translate } from './i18n'
import type { Build, FusionDef, GameData, MoveDef, Objective, StatBlock } from './types'

export interface ScoreBreakdown {
  total: number
  /**
   * dps: DPS su un bersaglio singolo, i boss della mappa (× danno a élite e jefes); ehp: PS effettivi con
   * il recupero di WINDOW_SECONDS; clear: danno alle ondate (DPS sui nemici della mappa × area).
   */
  axes: { dps: number; ehp: number; clear: number }
  contributions: { source: string; label: string; delta: number }[]
  unmodeled: { source: string; reason: string }[]
  /** Formule globali stimate: fusioni (se la build ha Unioni) e armatura (se ARMOR_IS_ESTIMATED). */
  estimated: boolean
  /** Sorgenti il cui effetto (speciale o la mossa senza anteprima del gioco) è una stima. */
  estimatedSources: string[]
}

/**
 * Pesi del punteggio Σ peso · ln(asse) (sommano a 1; `move` = velocità di movimento).
 * - speed (Speedrun, classifica "vittoria più rapida"): si vince battendo i boss, la cui vita è fissata
 *   alla comparsa: conta soprattutto il DPS su bersaglio singolo contro i boss (con `eliteDamage`, senza
 *   area), poi la velocità di movimento (si attraversa la mappa e si raggiungono gli altari) e un po' di
 *   sopravvivenza (morire annulla la corsa).
 * - damage (Danno massimo, classifica "più abbattimenti"): conta il danno totale su tante ondate, cioè il
 *   DPS sui nemici della mappa per l'area colpita (clear); un po' di sopravvivenza per durare.
 * - survival (Sopravvivenza, modalità senza fine): soprattutto i PS effettivi con il recupero; un po' di
 *   pulizia (le ondate vanno tenute basse) e di DPS sui boss.
 * Sono una scelta del motore, non valori del gioco.
 */
export const OBJECTIVE_WEIGHTS: Record<Objective, { dps: number; ehp: number; clear: number; move: number }> = {
  speed: { dps: 0.6, ehp: 0.15, clear: 0.05, move: 0.2 },
  damage: { dps: 0.05, ehp: 0.15, clear: 0.8, move: 0 },
  survival: { dps: 0.1, ehp: 0.75, clear: 0.15, move: 0 },
}

/** Classifiche del gioco per obiettivo: "Supervivencia más larga", "Victoria más rápida" (anche in Pesadilla), "Más bajas". */
export const LEADERBOARD_MODE: Record<Objective, string[]> = {
  survival: ['endless'],
  speed: ['fast', 'nightmare'],
  damage: ['kills'],
}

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

/**
 * Recupero (gioco): il robo di vita scatta a ogni colpo con probabilità = robo di vita e cura 1 + 0,5% dei
 * PS massimi; cura dei drenaggi e del Cascabel Concha si somma, tutto in un budget di 5% dei PS al secondo;
 * Poción, Restos e Cascabel Alivio rigenerano anche una % dei PS; il totale × `healing`.
 */
export const WINDOW_SECONDS = 60
export const LEECH_BUDGET_PER_SEC = 0.05
export const LIFESTEAL_HEAL_BASE = 1
export const LIFESTEAL_HEAL_PER_MAXHP = 0.005
export const SHELL_BELL_DRAIN = 0.008
export const PCT_REGEN_ITEMS: Readonly<Record<string, number>> = { potion: 0.0008, leftovers: 0.0015, 'soothe-bell': 0.0005 }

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

/** Boss di una mappa (pesi uguali), per il DPS su bersaglio singolo; cache per GameData e mappa. */
const bossCache = new WeakMap<GameData, Map<string, EnemyMix[] | null>>()
export function bossMixOf(data: GameData, mapKey: string): EnemyMix[] | null {
  let byMap = bossCache.get(data)
  if (!byMap) { byMap = new Map(); bossCache.set(data, byMap) }
  if (byMap.has(mapKey)) return byMap.get(mapKey)!
  const map = data.maps?.find(m => m.key === mapKey)
  const mons = indexOf(data).mons
  const list = (map?.bosses ?? []).flatMap(k => { const m = mons.get(k); return m ? [{ types: [...m.types], w: 1 }] : [] })
  const mix = list.length ? list.map(e => ({ types: e.types, w: 1 / list.length })) : null
  byMap.set(mapKey, mix)
  return mix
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

export interface ValidUnion { a: MoveDef; b: MoveDef; key: string; fusion: FusionDef }

/**
 * Unioni della build che diventano fusioni, come la Macchina di Bill: entrambe le mosse note, nella build
 * e in una sola Unione; non si può creare due volte la stessa fusione (tranne la glitch).
 */
export function validUnions(build: Build, data: GameData, unmodeled: Unmodeled[] = []): ValidUnion[] {
  const ix = indexOf(data)
  const out: ValidUnion[] = []
  const used = new Set<string>()
  const made = new Set<string>()
  for (const [ka, kb] of build.unions) {
    const key = `${ka}+${kb}`
    const a = ix.moves.get(ka), b = ix.moves.get(kb)
    if (!a || !b) { unmodeled.push({ source: key, reason: 'Unione con mossa sconosciuta nei dati di gioco: non valutata' }); continue }
    if (!build.moves.includes(ka) || !build.moves.includes(kb)) { unmodeled.push({ source: key, reason: 'Unione con mosse non presenti nella build: non valutata' }); continue }
    if (ka === kb || used.has(ka) || used.has(kb)) { unmodeled.push({ source: key, reason: 'mossa già in un\'altra Unione: non valutata' }); continue }
    const fusion = cachedFusion(a, b, data.fusions)
    if (fusion.kind !== 'glitch' && made.has(fusion.key)) { unmodeled.push({ source: key, reason: 'fusione già creata: il gioco non la ripete' }); continue }
    used.add(ka); used.add(kb); made.add(fusion.key)
    out.push({ a, b, key, fusion })
  }
  return out
}

function compute(build: Build, data: GameData, objective: Objective): Computed {
  const ix = indexOf(data)
  const unmodeled: Unmodeled[] = []
  const mon = ix.mons.get(build.monKey)
  const effects = collectEffects(build, data, objective)
  unmodeled.push(...effects.unmodeled)
  const estimatedSources = [...effects.estimatedSources]
  const axes = { dps: 0, ehp: 0, clear: 0 }
  if (!mon) return { total: sumLog(axes, 1, objective), axes, unmodeled, estimatedSources }
  const stats = applyTypeBoost(finalizeStats(applyModGroups(baseStatsFor(build, data, mon), effects.groups)), effects.typeBoost)
  const mix = build.map ? enemyMixOf(data, build.map) : null
  if (build.map && !mix) unmodeled.push({ source: build.map, reason: 'mappa sconosciuta nei dati di gioco: nemico neutro' })
  const bosses = build.map ? bossMixOf(data, build.map) ?? mix : null
  const base: DpsCtx = { typeChart: data.typeChart, monTypes: mon.types, adaptability: mon.passive === 'adaptability' }
  const mobCtx: DpsCtx = { ...base, ...(mix ? { enemyMix: mix } : {}) }
  const bossCtx: DpsCtx = { ...base, ...(bosses ? { enemyMix: bosses } : {}), dmgMul: stats.eliteDamage }

  // Le Unioni sono fusioni: le due mosse d'origine non sparano più, spara la fusione.
  const unions = validUnions(build, data, unmodeled)
  const fused = new Set(unions.flatMap(u => [u.a.key, u.b.key]))

  let mob = 0, boss = 0, hits = 0, drain = 0
  for (const k of build.moves) {
    const m = ix.moves.get(k)
    if (!m) { unmodeled.push({ source: k, reason: 'mossa sconosciuta nei dati di gioco: non valutata' }); continue }
    if (fused.has(k)) continue
    if (ARCH_UNMODELED.has(m.arch)) { unmodeled.push({ source: k, reason: ARCH_UNMODELED_REASON[m.arch] ?? 'effetto della mossa non valutato' }); continue }
    if (ARCH_DPS_ESTIMATED.has(m.arch) && !estimatedSources.includes(k)) estimatedSources.push(k)
    const d = moveDps(m, stats, mobCtx)
    mob += d
    boss += moveDps(m, stats, bossCtx)
    hits += hitsPerUse(m, stats) / moveCooldown(m, stats)
    if (m.drain > 0) drain += d * m.drain
  }
  for (const u of unions) {
    mob += fusionDps(u.fusion, u.a, u.b, stats, mobCtx)
    boss += fusionDps(u.fusion, u.a, u.b, stats, bossCtx)
    hits += u.fusion.hits / fusionCooldown(u.fusion, stats)
  }

  axes.dps = boss
  axes.ehp = sustainedEhp(build, data, mon, stats, effects.dmgTaken, hits, drain + SHELL_BELL_DRAIN * (build.items['shell-bell'] ?? 0) * mob)
  // Ondate: il DPS per bersaglio × l'area (più area, più nemici colpiti: stima del motore).
  axes.clear = mob * stats.area
  return { total: sumLog(axes, stats.moveSpeed, objective), axes, unmodeled, estimatedSources }
}

/**
 * PS effettivi su WINDOW_SECONDS (formula del motore con le regole di recupero del gioco):
 * (PS + scudo + 60 × recupero al secondo) / (frazione di danno che arriva × tipi dei nemici × passiva).
 * `hitsPerSec` e `drainHps` sono per bersaglio.
 */
export function sustainedEhp(build: Build, data: GameData, mon: GameData['mons'][number], s: StatBlock, dmgTaken: number, hitsPerSec: number, drainHps: number): number {
  const leech = Math.min(LEECH_BUDGET_PER_SEC * s.maxHp,
    hitsPerSec * Math.max(0, s.lifesteal) * (LIFESTEAL_HEAL_BASE + LIFESTEAL_HEAL_PER_MAXHP * s.maxHp) + Math.max(0, drainHps))
  let pct = 0
  for (const [k, v] of Object.entries(PCT_REGEN_ITEMS)) pct += v * (build.items[k] ?? 0)
  const sustain = Math.max(0, s.healing) * (s.regen + pct * s.maxHp + leech)
  const mix = build.map ? enemyMixOf(data, build.map) : null
  const incoming = mix ? incomingTypeFactor(mon.types, mix, data.typeChart) : 1
  return (s.maxHp + s.shieldMax + WINDOW_SECONDS * sustain) / (damageTakenFraction(s) * incoming * dmgTaken)
}

function sumLog(axes: { dps: number; ehp: number; clear: number }, moveSpeed: number, objective: Objective): number {
  const w = OBJECTIVE_WEIGHTS[objective]
  const ln = (x: number) => Math.log(Math.max(x, 1e-6))
  return w.dps * ln(axes.dps) + w.ehp * ln(axes.ehp) + w.clear * ln(axes.clear) + w.move * ln(moveSpeed)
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
  for (const key of Object.keys(build.vitamins)) {
    if (!build.vitamins[key]) continue
    const { [key]: _removed, ...rest } = build.vitamins
    const v = data.vitamins?.find(x => x.key === key)
    contributions.push({ source: `vitamin:${key}`, label: `Vitamina: ${v ? name(v.name) : key}`, delta: without({ ...build, vitamins: rest }) })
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
