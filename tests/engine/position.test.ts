import { describe, test, expect } from 'vitest'
import { moveReach, AIM_RANGE } from '../../src/engine/combat'
import { dynMul, shareBeyond, shareWithin, AIM_DEFAULT } from '../../src/engine/runtime'
import { passiveFx } from '../../src/engine/passives'
import { computeBaseStats } from '../../src/engine/stats'
import type { Mon, MoveDef } from '../../src/engine/types'
import { fixtureData as data } from '../fixtures/game-data.fixture'

const s = computeBaseStats(data.mons[0]!, 0)
const mv = (o: Partial<MoveDef>): MoveDef => ({ ...data.moves[0]!, count: 1, area: 2, speed: 10, dur: 1, ...o })

describe('distanza dei nemici (orda uniforme nella portata della mossa)', () => {
  test('quote entro e oltre r m sul cerchio della portata', () => {
    expect(shareWithin({ reach: 8 }, 4)).toBeCloseTo(0.25)
    expect(shareBeyond({ reach: 12 }, 9)).toBeCloseTo(1 - (9 / 12) ** 2)
    expect(shareWithin({ reach: 3 }, 4)).toBe(1)
    expect(shareBeyond({}, 9)).toBeCloseTo(1 - (9 / AIM_DEFAULT) ** 2)
  })
  test('portata: proiettili fin dove arrivano entro la mira, Golpe max(6, area + 3), intorno a te l\'area', () => {
    const lvl = { moveLevel: 1 }
    expect(moveReach(mv({ arch: 'bolt', speed: 10, dur: 0.5 }), { ...s, projSpeed: 1, duration: 1 }, lvl)).toBeCloseTo(5)
    expect(moveReach(mv({ arch: 'bolt', speed: 40, dur: 1 }), { ...s, projSpeed: 1, duration: 1 }, lvl)).toBe(AIM_RANGE.bolt)
    expect(moveReach(mv({ arch: 'strike', area: 2 }), { ...s, area: 1 }, lvl)).toBe(6)
    expect(moveReach(mv({ arch: 'nova', area: 4 }), { ...s, area: 1.5 }, lvl)).toBeCloseTo(6)
    expect(moveReach(mv({ arch: 'meteor' }), s, lvl)).toBe(14)
  })
  test('Puntería Ventosa ×1,2 ai colpi oltre 8 m', () => {
    const flat: Mon = { ...data.mons[0]!, key: 'x', passive: 'suction-aim' }
    const fx = passiveFx('suction-aim', { mon: flat, L: 50, zoneMul: 1, s, area: 1, targets: 1, hits: 1, parts: [], contactRate: 2, baseMoveSpeed: 1 })
    const part = { key: 'k', arch: 'bolt', type: 'water' as const, cls: 'special' as const, status: null, statusChance: 0, mob: 1, boss: 1, clear: 1, hits: 1, cd: 1 }
    expect(fx.partMul!({ ...part, reach: 16 })).toBeCloseTo(1 + 0.2 * (1 - (8 / 16) ** 2))
    expect(fx.partMul!({ ...part, reach: 5 })).toBe(1)
  })
  test('Marabunta: +1% ogni 8 nemici vivi, al più ×1,2', () => {
    const d = { metronome: 0, claw: null, cell: 0, reaper: 0, amber: null, adrenaline: 0, abyss: null, fast: 0, lure: 0, rage: false, swarm: { per: 8, max: 0.2 } }
    const st = { lambda: 0, killRate: 0, kills: 0, hpFrac: 1, eliteKills: 0 }
    expect(dynMul(d, { ...st, alive: 80 })).toBeCloseTo(1.1)
    expect(dynMul(d, { ...st, alive: 1000 })).toBeCloseTo(1.2)
    expect(dynMul(d, st)).toBe(1)
  })
})
