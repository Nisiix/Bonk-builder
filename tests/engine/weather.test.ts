import { describe, test, expect } from 'vitest'
import { mapWeather, weatherTypeMul, withWeatherMove, shareOf, expectedMul, weatherMovesOf, weatherPassiveMods, scaleMod } from '../../src/engine/weather'
import { moveDps } from '../../src/engine/combat'
import { passiveFx } from '../../src/engine/passives'
import { computeBaseStats } from '../../src/engine/stats'
import type { GameData, Mon, MoveDef } from '../../src/engine/types'
import { fixtureData as data } from '../fixtures/game-data.fixture'

const withMaps = (maps: { key: string; weather: string[] }[]): GameData =>
  ({ ...data, maps: maps.map(m => ({ ...data.maps![0]!, ...m })) })

describe('quote di meteo della mappa', () => {
  test('lista della mappa a caso per zona: i doppioni contano due volte', () => {
    const d = withMaps([{ key: 'm', weather: ['clear', 'clear', 'rain'] }])
    const sh = mapWeather(d, { map: 'm' }, undefined)
    expect(sh.clear).toBeCloseTo(2 / 3)
    expect(sh.rain).toBeCloseTo(1 / 3)
  })
  test('senza mappa o mappa sconosciuta: sereno', () => {
    expect(mapWeather(data, {}, undefined)).toEqual({ clear: 1 })
    expect(mapWeather(data, { map: 'nessuna' }, undefined)).toEqual({ clear: 1 })
  })
  test('passiva col meteo permanente e Politoed con la pioggia', () => {
    const d = withMaps([{ key: 'm', weather: ['sun'] }])
    expect(mapWeather(d, { map: 'm' }, { key: 'x', passive: 'drizzle' })).toEqual({ rain: 1 })
    expect(mapWeather(d, { map: 'm' }, { key: 'politoed', passive: 'swift-swim' })).toEqual({ rain: 1 })
  })
  test('mossa di clima per una quota del tempo', () => {
    const sh = withWeatherMove({ clear: 0.5, sun: 0.5 }, 'rain', 0.4)
    expect(sh.clear).toBeCloseTo(0.3)
    expect(sh.sun).toBeCloseTo(0.3)
    expect(sh.rain).toBeCloseTo(0.4)
    expect(shareOf(sh, 'sun', 'rain')).toBeCloseTo(0.7)
  })
  test('mosse di clima riconosciute dalla chiave', () => {
    const m = (key: string, arch: MoveDef['arch']) => ({ key, arch }) as MoveDef
    expect(weatherMovesOf([m('rain-dance', 'weather'), m('tackle', 'strike'), m('hail', 'weather'), m('snowscape', 'weather')]).map(x => x.w)).toEqual(['rain', 'hail'])
  })
})

describe('moltiplicatore del meteo sul tipo', () => {
  test('×1,3 ai favoriti, ×0,75 agli sfavoriti, valore atteso', () => {
    expect(weatherTypeMul({ rain: 1 }, 'water')).toBeCloseTo(1.3)
    expect(weatherTypeMul({ rain: 1 }, 'fire')).toBeCloseTo(0.75)
    expect(weatherTypeMul({ rain: 1 }, 'grass')).toBeCloseTo(1)
    expect(weatherTypeMul({ clear: 0.5, sun: 0.5 }, 'fire')).toBeCloseTo(1.15)
    expect(weatherTypeMul({ sand: 1 }, 'steel')).toBeCloseTo(1.3)
    expect(weatherTypeMul({ ash: 1 }, 'ice')).toBeCloseTo(0.75)
  })
  test('il DPS delle mosse segue il meteo del contesto', () => {
    const flat: Mon = { key: 't', name: 'T', types: ['normal'], base: { hp: 50, atk: 50, def: 50, spa: 50, spd: 50, spe: 50 }, learnable: [] }
    const s = computeBaseStats(flat, 0)
    const ctx = { typeChart: data.typeChart }
    const water = data.moves.find(m => m.type === 'water' && m.dmg > 0)!
    const fire = data.moves.find(m => m.type === 'fire' && m.dmg > 0)!
    expect(moveDps(water, s, { ...ctx, weather: { rain: 1 } }) / moveDps(water, s, ctx)).toBeCloseTo(1.3)
    expect(moveDps(fire, s, { ...ctx, weather: { rain: 0.5, clear: 0.5 } }) / moveDps(fire, s, ctx)).toBeCloseTo(0.875)
  })
})

describe('passive col meteo', () => {
  const flat: Mon = { key: 't', name: 'T', types: ['grass'], base: { hp: 50, atk: 50, def: 50, spa: 50, spd: 50, spe: 50 }, learnable: [], passive: 'chlorophyll' }
  const env = (weather: Record<string, number>, map?: string) => ({
    mon: flat, L: 50, zoneMul: 1, s: computeBaseStats(flat, 0), area: 1, targets: 1, hits: 1, parts: [], contactRate: 2, baseMoveSpeed: 1, weather, ...(map ? { map } : {}),
  })
  test('Clorofila ×1,2 col sole, in proporzione alla quota', () => {
    expect(passiveFx('chlorophyll', env({ sun: 1 })).mobMul).toBeCloseTo(1.2)
    expect(passiveFx('chlorophyll', env({ sun: 0.5, clear: 0.5 })).mobMul).toBeCloseTo(1.1)
    expect(passiveFx('chlorophyll', env({ clear: 1 })).mobMul).toBeCloseTo(1)
  })
  test('Hocico Trufa ×1,2 nel Ghiacciaio anche senza grandine', () => {
    expect(passiveFx('truffle-snout', env({ clear: 1 }, 'glacier')).mobMul).toBeCloseTo(1.2)
    expect(passiveFx('truffle-snout', env({ hail: 0.5, clear: 0.5 }, 'forest')).mobMul).toBeCloseTo(1.1)
  })
  test('Chorro Arena: aura ×1,3 e danno ×2 con la sabbia', () => {
    const base = passiveFx('sand-jet', env({ clear: 1 })).ticks[0]!.v
    expect(passiveFx('sand-jet', env({ sand: 1 })).ticks[0]!.v / base).toBeCloseTo(2.6)
  })
  test('velocità col meteo come mod atteso', () => {
    expect(weatherPassiveMods('swift-swim', { rain: 0.5, clear: 0.5 })).toEqual([{ stat: 'moveSpeed', mul: expect.closeTo(1.15, 6) }])
    expect(weatherPassiveMods('swift-swim', { clear: 1 })).toEqual([])
    expect(scaleMod({ stat: 'armor', add: 10 }, 0.25)).toEqual({ stat: 'armor', add: 2.5 })
    expect(expectedMul(0.5, 2)).toBeCloseTo(1.5)
  })
})
