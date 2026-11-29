/**
 * Piano di una build già calcolata (quella salvata con la classifica), senza rifare la ricerca: fasi, punteggio,
 * passi, benedizioni ed elementi della mappa si ricavano dalla build come fa optimize per la build vincitrice.
 * Restano vuote le alternative e gli esclusi (vengono dalla ricerca): li dà solo la ricerca completa (optimize).
 * Speedrun: il piano della corsa si rifà verso la build salvata e vale solo se arriva proprio a quella build
 * (benedizioni ed elementi della mappa compresi); altrimenti null, e si rifà la ricerca.
 * Sta fuori da src/engine (non entra nell'impronta del motore): usa solo funzioni esportate del motore; le note
 * e i passi ricopiano optimizer.ts, e tests/saved-plan.test.ts li confronta con optimize.
 */
import { FUSION_IS_ESTIMATED } from './engine/combat'
import { adviceOf, emptyAdvice } from './engine/blessings'
import type { BlessingAdvice } from './engine/blessings'
import { translate } from './engine/i18n'
import { chooseMapPicks, mapAdviceOf } from './engine/mapchoices'
import type { MapAdvice, MapCtx } from './engine/mapchoices'
import { economyOf, endlessProbe, evaluate, moveLevelOf, phasedRun, scoreTotal, withPhasedRun } from './engine/objectives'
import type { ScoreBreakdown } from './engine/objectives'
import {
  BLESSINGS_SOURCE, MAP_NOTES_SOURCE, MAX_ITEM_COPIES, MOVE_SLOTS, MOVE_SLOTS_WITH_LAB, OBJECTIVE_LABEL, blessingsFor, fmtPct, leagueOpts,
} from './engine/optimizer'
import type { OptimizeRequest, OptimizeResult, PlanStep } from './engine/optimizer'
import { planPhases } from './engine/phases'
import type { BuildPhase } from './engine/phases'
import { speedBlessings, speedPhases, speedPlan, speedPlanData, speedRunAt, withSpeedPlan } from './engine/speedplan'
import type { BlessingCost, SpeedPlan } from './engine/speedplan'
import type { Build, GameData, Objective } from './engine/types'


/** Piano ricavato da una build salvata (`fromSaved`: senza ricerca, quindi senza alternative né esclusi). */
export type SavedPlan = OptimizeResult & { fromSaved: true }

export function planFromBuild(data: GameData, req: OptimizeRequest, build: Build): SavedPlan | null {
  const slots = (req.fourthSlot || req.labMax) ? MOVE_SLOTS_WITH_LAB : MOVE_SLOTS
  const obj = req.objective
  if (obj === 'speed') return speedFromBuild(data, req, build, slots)
  const ph = planPhases(data, build, obj, slots, MAX_ITEM_COPIES, leagueOpts(req))
  const valid = ph.builds.length === 3 && (obj !== 'survival' || ph.phases.slice(0, 2).every(p => p.survives))
  const run = valid ? phasedRun(build, ph.builds.slice(0, 2), data, obj) : null
  const base = evaluate(build, data, obj)
  const score = run ? withPhasedRun(base, run) : base
  const blessings = blessingAdvice(data, build, obj)
  const mapAdvice = mapAdviceFor(data, build, obj)
  const reached = obj === 'survival' ? endlessProbe(build, data)?.level ?? null : ph.reached
  return {
    build, score: withMapNotes(withBlessingNotes(score, blessings), mapAdvice), alternatives: [], excluded: [],
    steps: planSteps(data, build, score, obj, new Set(req.ownedItems ?? [])),
    phases: withPhaseBlessings(ph.phases, blessings),
    levelBasis: { requested: req.level, used: build.level, reached, fromRun: !!req.levelFromRun },
    blessings, mapAdvice, fromSaved: true,
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Speedrun: piano della corsa verso la build salvata (al livello della richiesta, da cui parte la ricerca, poi al
 * livello della build), con le benedizioni e gli elementi della mappa di optimizeSpeed; vale solo se la corsa arriva
 * esattamente alla build salvata.
 */
function speedFromBuild(data: GameData, req: OptimizeRequest, build: Build, slots: number): SavedPlan | null {
  if (!speedPlanData(data, build)) return null
  const free = !!req.levelFromRun
  const bare: Build = { ...build }
  delete bare.blessings
  delete bare.mapPicks
  const noPicks: Build = { ...build }
  delete noPicks.mapPicks
  for (const level of [...new Set([req.level, build.level])]) {
    let p = speedPlan(data, { ...bare, level }, slots, MAX_ITEM_COPIES, !free)
    if (!p) continue
    let advice: BlessingAdvice = emptyAdvice()
    let cost: BlessingCost[] | undefined
    if (build.blessings?.length) {
      const sb = speedBlessings(data, p.final, slots, MAX_ITEM_COPIES, !free, p)
      if (!sb || !same(sb.plan.final, noPicks)) continue
      p = sb.plan; advice = sb.choice.advice; cost = sb.cost
    } else if (!same(p.final, noPicks)) continue
    let mapAdvice: MapAdvice
    const farm = p.legs.map(l => l.wakeSec)
    const runOf = (b: Build) => speedRunAt(data, b, farm, slots, MAX_ITEM_COPIES, !free, cost)
    const ch = chooseMapPicks(p.final, data, 'speed', { score: b => { const run = runOf(b); return run ? -run.totalSec : -Infinity }, rank: b => scoreTotal(b, data, 'speed') })
    if (build.mapPicks?.length) {
      const best = [runOf(build), speedPlan(data, build, slots, MAX_ITEM_COPIES, !free, cost)].filter((x): x is SpeedPlan => !!x && same(x.final, build)).sort((x, y) => x.totalSec - y.totalSec)[0]
      if (!best) continue
      p = best; mapAdvice = mapAdviceOf(build.mapPicks, false, ch.counts)
    } else mapAdvice = mapAdviceOf([], false, ch.counts)
    const score = withSpeedPlan(evaluate(p.final, data, 'speed'), p)
    return {
      build: p.final, score: withMapNotes(withBlessingNotes(score, advice), mapAdvice), alternatives: [], excluded: [],
      steps: planSteps(data, p.final, score, 'speed', new Set(req.ownedItems ?? [])),
      phases: withPhaseBlessings(speedPhases(data, p), advice),
      levelBasis: { requested: req.level, used: p.final.level, reached: p.level, fromRun: free },
      blessings: advice, mapAdvice, fromSaved: true,
    }
  }
  return null
}

/** Benedizioni consigliate per le benedizioni della build (le stesse zone, classifiche e offerte di blessingsFor). */
function blessingAdvice(data: GameData, build: Build, obj: Objective): BlessingAdvice | null {
  const bare: Build = { ...build }
  delete bare.mapPicks
  const ch = blessingsFor(data, bare, obj)
  if (!ch) return null
  return adviceOf(build.blessings ?? ch.zones, ch.rankings, ch.schedule)
}

function mapAdviceFor(data: GameData, build: Build, obj: Objective): MapAdvice | null {
  if (!build.map || !data.director) return null
  const ctx: MapCtx = {
    score: b => scoreTotal(b, data, obj),
    levelOf: b => (obj === 'survival' ? endlessProbe(b, data)?.level : economyOf(b, data, obj)?.level) ?? null,
  }
  if (obj === 'survival') {
    const bare: Build = { ...build }
    delete bare.mapPicks
    const pr = endlessProbe(bare, data)
    if (pr) { ctx.endlessSec = pr.survivedSec; ctx.endlessPhaseSecs = data.director.stageSeconds }
  }
  const ch = chooseMapPicks(build, data, obj, ctx)
  return mapAdviceOf(build.mapPicks ?? [], obj === 'survival', ch.counts)
}

// --- copie di optimizer.ts (note e passi), confrontate con optimize nei test ---

function withMapNotes(score: ScoreBreakdown, advice: MapAdvice | null): ScoreBreakdown {
  if (!advice) return score
  const have = new Set(score.unmodeled.map(u => `${u.source}\u0000${u.reason}`))
  const add = advice.unmodeled.filter(reason => !have.has(`${MAP_NOTES_SOURCE}\u0000${reason}`)).map(reason => ({ source: MAP_NOTES_SOURCE, reason }))
  return add.length ? { ...score, unmodeled: [...score.unmodeled, ...add] } : score
}

function withBlessingNotes(score: ScoreBreakdown, advice: BlessingAdvice | null): ScoreBreakdown {
  if (!advice) return score
  const have = new Set(score.unmodeled.map(u => `${u.source}\u0000${u.reason}`))
  const add = advice.unmodeled.filter(reason => !have.has(`${BLESSINGS_SOURCE}\u0000${reason}`)).map(reason => ({ source: BLESSINGS_SOURCE, reason }))
  return add.length ? { ...score, unmodeled: [...score.unmodeled, ...add] } : score
}

function withPhaseBlessings(phases: BuildPhase[], advice: BlessingAdvice | null): BuildPhase[] {
  if (!advice) return phases
  return phases.map((p, i) => {
    const a = advice.phases[i]
    return a ? { ...p, blessings: { keys: a.keys, count: a.count, ...(a.porygon ? { porygon: a.porygon } : {}) } } : p
  })
}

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
