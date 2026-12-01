import { describe, test, expect } from 'vitest'
import { pressureTable, simulateKos } from '../../src/engine/pressure'
import type { PressureInput } from '../../src/engine/pressure'
import { passiveFx } from '../../src/engine/passives'
import type { RtSim } from '../../src/engine/runtime'
import { computeBaseStats } from '../../src/engine/stats'
import type { Mon } from '../../src/engine/types'
import { fixtureData as data } from '../fixtures/game-data.fixture'

const tab = pressureTable(data, 'prato')!
const rt = (o: Partial<RtSim> = {}): RtSim => ({
  perKill: 0, perKillElite: 0, perKillHeal: 0, perDodge: 0, dodgeCap: 0, thorns: 0, blocks: [], halves: [], contactCut: 0, ccCut: 0,
  eliteMul: 1, healTaken: 0, shieldHps: 0, rescues: [], lowHp: [],
  dyn: { metronome: 0, claw: null, cell: 0, reaper: 0, amber: null, adrenaline: 0, abyss: null, fast: 0, lure: 0, rage: false }, ...o,
})
const stats = computeBaseStats(data.mons[0]!, 0)
const input = (o: Partial<PressureInput> = {}): PressureInput => ({ clearDps: 400, taken: 1, heal: 0, ...o, stats: { ...stats, ...o.stats } })

describe('PS pieni e ritorno nel tempo (simulazione delle ondate)', () => {
  test('flag delle passive', () => {
    const flat: Mon = { ...data.mons[0]!, key: 'x', passive: 'x' }
    const env = { mon: flat, L: 50, zoneMul: 1, s: stats, area: 1, targets: 1, hits: 1, parts: [], contactRate: 2, baseMoveSpeed: 1 }
    expect(passiveFx('multiscale', env).fullHalf).toBe(true)
    expect(passiveFx('time-travel', env).rewind).toEqual({ every: 30, back: 5, min: 0.06 })
  })
  for (const [name, o] of [['Multiescamas', { fullHalf: true }], ['Viaje en el Tiempo', { rewind: { every: 30, back: 5, min: 0.06 } }]] as const) {
    test(`${name}: mai peggio, e meglio sotto pressione`, () => {
      const base = simulateKos(data, tab, input({ rt: rt(), heal: 2 }))
      const withFx = simulateKos(data, tab, input({ rt: rt(o), heal: 2 }))
      expect(withFx.survivedSec).toBeGreaterThanOrEqual(base.survivedSec)
      expect(withFx.margin + withFx.survivedSec).toBeGreaterThan(base.margin + base.survivedSec)
    })
  }
})
