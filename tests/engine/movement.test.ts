import { describe, test, expect } from 'vitest'
import { passiveFx, MOVING_SHARE, ZONE_TICK, type PassiveEnv } from '../../src/engine/passives'
import { PLAYER_SPEED } from '../../src/engine/economy'
import { computeBaseStats } from '../../src/engine/stats'
import type { Mon } from '../../src/engine/types'
import { fixtureData as data } from '../fixtures/game-data.fixture'

const flat: Mon = { ...data.mons[0]!, key: 'x', passive: 'x' }
const env = (o: Partial<PassiveEnv> = {}): PassiveEnv => ({
  mon: flat, L: 50, zoneMul: 1, s: computeBaseStats(flat, 0), area: 1, targets: 1, hits: 1, parts: [], contactRate: 2, baseMoveSpeed: 1,
  weather: { clear: 1 }, ...o,
})

describe('corsa e stare fermi (quota in movimento)', () => {
  test('scie a terra: una pozza ogni `every` s correndo, un nemico ci passa 1 s (colpo ogni 0,45 s)', () => {
    const t = passiveFx('magma-armor', env()).ticks[0]!
    expect(t.v).toBeCloseTo(3 + 0.5 * 50)
    expect(t.rate).toBeCloseTo((MOVING_SHARE / 0.3) * (1 / ZONE_TICK))
    expect(t).toMatchObject({ type: 'fire', n: 1, boss: false, status: 'burn', chance: 0.35 })
    const mag = passiveFx('magma-armor', env({ mon: { ...flat, key: 'magcargo' } })).ticks[0]!
    expect(mag.v / t.v).toBeCloseTo(1.2)
  })
  test('Cascos Ígneos: impronte più forti con la velocità in più (al più ×1,5); Rapidash ×1,1 correndo', () => {
    const base = passiveFx('blazing-hooves', env({ s: { ...computeBaseStats(flat, 0), moveSpeed: 1 } })).ticks[0]!.v
    const s = { ...computeBaseStats(flat, 0), moveSpeed: 1.4 }
    expect(passiveFx('blazing-hooves', env({ s })).ticks[0]!.v / base).toBeCloseTo(1.2)
    const fast = { ...computeBaseStats(flat, 0), moveSpeed: 3 }
    expect(passiveFx('blazing-hooves', env({ s: fast })).ticks[0]!.v / base).toBeCloseTo(1.5)
    const r = passiveFx('blazing-hooves', env({ mon: { ...flat, key: 'rapidash' } }))
    expect(r.mobMul).toBeCloseTo(1 + MOVING_SHARE * 0.1)
    expect(r.ticks[0]!.rate).toBeCloseTo((MOVING_SHARE / 0.2) / ZONE_TICK)
  })
  test('Embestida Imparable: ×0,75 danno ricevuto correndo, travolge al ritmo dei contatti', () => {
    const fx = passiveFx('rhino-charge', env())
    expect(fx.takenMul).toBeCloseTo(1 - 0.25 * MOVING_SHARE)
    expect(fx.ticks[0]!.rate).toBeCloseTo(MOVING_SHARE * 2)
    expect(fx.ticks[0]).toMatchObject({ type: 'rock', cls: 'physical', n: 1, status: 'stun', chance: 0.3 })
  })
  test('Dinamo: una scarica ogni 60 m percorsi su 4 nemici', () => {
    const t = passiveFx('dynamo', env()).ticks[0]!
    expect(t.rate).toBeCloseTo(MOVING_SHARE * PLAYER_SPEED / 60)
    expect(t).toMatchObject({ n: 4, type: 'electric', status: 'paralysis', chance: 0.5 })
  })
  test('Ojo del Tiempo ×1,2 da fermo, in proporzione al tempo fermo', () => {
    expect(passiveFx('time-eye', env()).mobMul).toBeCloseTo(1 + 0.2 * (1 - MOVING_SHARE))
  })
  test('Falso Árbol ×0,85 con la pioggia', () => {
    expect(passiveFx('mimic-tree', env({ weather: { rain: 0.5, clear: 0.5 } })).mobMul).toBeCloseTo(1 - 0.15 * 0.5)
    expect(passiveFx('mimic-tree', env()).mobMul).toBeCloseTo(1)
  })
})
