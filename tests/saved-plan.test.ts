import { describe, expect, test } from 'vitest'
import { optimize } from '../src/engine/optimizer'
import type { OptimizeRequest, OptimizeResult } from '../src/engine/optimizer'
import type { Objective } from '../src/engine/types'
import { handleMessage } from '../src/engine/optimizer.worker'
import { planFromBuild } from '../src/savedPlan'
import { directRunner } from '../src/store'
import { farmFixture } from './fixtures/game-data.fixture'

const data = farmFixture()
const map = data.maps![0]!.key
const reqOf = (objective: Objective): OptimizeRequest =>
  ({ monKey: 'bulbasaur', objective, level: 40, fourthSlot: true, labMax: true, map, levelFromRun: true, profile: 'fast' })

/**
 * Le parti del piano che vengono dalla build vincitrice: uguali a quelle di optimize. I passi no (optimize li fa col
 * punteggio della ricerca, prima degli elementi della mappa), né il livello raggiunto (prima della mappa).
 */
const core = (r: OptimizeResult) => ({ build: r.build, score: r.score, phases: r.phases, blessings: r.blessings, mapAdvice: r.mapAdvice })

describe('piano dalla build salvata', () => {
  for (const objective of ['damage', 'survival', 'speed'] as const) {
    test(`${objective}: stesso piano di optimize per la sua build`, () => {
      const r = optimize(data, reqOf(objective))
      const s = planFromBuild(data, reqOf(objective), JSON.parse(JSON.stringify(r.build)))
      expect(s).not.toBeNull()
      expect(s!.fromSaved).toBe(true)
      expect(core(s!)).toEqual(core(r))
      expect(s!.alternatives).toEqual([])
      expect(s!.steps.map(x => `${x.kind}:${x.key}`).sort()).toEqual(r.steps.map(x => `${x.kind}:${x.key}`).sort())
      if (objective === 'speed') expect(s!.steps).toEqual(r.steps)
    }, 120000)
  }
  test('Speedrun: una build con cui nessuna corsa vince dà null, e il runner rifà la ricerca', async () => {
    const r = optimize(data, reqOf('speed'))
    const other = { ...r.build, moves: [], unions: [], items: {}, relics: [], vitamins: {}, moveLevels: {}, fusionStars: {} }
    expect(planFromBuild(data, reqOf('speed'), other)).toBeNull()
    const out = await directRunner(data)(reqOf('speed'), other)
    expect('fromSaved' in out).toBe(false)
  }, 120000)
  test('il worker usa la build salvata del messaggio', () => {
    const r = optimize(data, reqOf('survival'))
    const out = handleMessage({ type: 'optimize', req: reqOf('survival'), data, saved: r.build }, {})
    expect(out.type).toBe('result')
    if (out.type === 'result') { expect('fromSaved' in out.result).toBe(true); expect(out.result.build).toEqual(r.build) }
  }, 120000)
  test('Speedrun senza corsa vinta nella classifica: punteggio delle sole lotte, niente fasi', () => {
    const r = optimize(data, reqOf('speed'))
    const s = planFromBuild(data, reqOf('speed'), r.build, { noRun: true })!
    expect(s.score.completed).toBe(false)
    expect(s.score.runSec).toBeUndefined()
    expect(s.phases).toEqual([])
    expect(s.score.unmodeled.some(u => u.reason.startsWith('Speedrun: nessuna corsa'))).toBe(true)
  }, 120000)
})
