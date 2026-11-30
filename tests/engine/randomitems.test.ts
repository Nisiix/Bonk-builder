import { describe, expect, test } from 'vitest'
import { collectEffects } from '../../src/engine/effects'
import { withMapPicks } from '../../src/engine/mapchoices'
import { guardianOf } from '../../src/engine/mapmods'
import { buildStats } from '../../src/engine/objectives'
import { bossBiggestHit, guardianSeconds, pressureTable } from '../../src/engine/pressure'
import type { PressureInput, PressureTable } from '../../src/engine/pressure'
import { addGifts, itemCategory, rarityOdds, rollOdds, takenOf } from '../../src/engine/randomitems'
import type { Build } from '../../src/engine/types'
import { fixtureData as data } from '../fixtures/game-data.fixture'

const all = [true, true, true, true, true]
const base: Build = { monKey: 'bulbasaur', level: 20, map: 'prato', labMax: true, moves: ['razor-leaf'], unions: [], items: { 'muscle-band': 2 }, relics: [], vitamins: {} }

describe('tiro della rarità', () => {
  test('somma 1, mai sotto il minimo', () => {
    for (const min of [0, 1, 2, 3]) {
      const o = rarityOdds(0, 20, 2, min, all)
      expect(o.reduce((a, x) => a + x, 0)).toBeCloseTo(1, 9)
      for (let r = 0; r < min; r++) expect(o[r]).toBe(0)
    }
  })
  test('più fortuna, zona e livello: rarità più alte', () => {
    const lo = rarityOdds(0, 5, 1, 2, all), hi = rarityOdds(100, 30, 3, 2, all)
    expect(hi[4]!).toBeGreaterThan(lo[4]!)
    expect(lo[4]).toBe(0) // zona 1 a livello basso: niente leggendari (rampa)
  })
  test('rarità senza strumenti: scende alla prima sotto', () => {
    const o = rarityOdds(0, 30, 3, 3, [true, true, true, false, false])
    expect(o[2]).toBeCloseTo(1, 9)
  })
})

describe('strumenti a caso', () => {
  test('categoria: lista fissa, poi la prima statistica che sale', () => {
    expect(itemCategory(data.items.find(i => i.key === 'thick-club')!)).toBe('dmg')
    expect(itemCategory(data.items.find(i => i.key === 'leftovers')!)).toBe('def')
    expect(itemCategory(data.items.find(i => i.key === 'wide-lens')!)).toBe('alt')
  })
  test('gli strumenti al massimo non escono', () => {
    const o = rollOdds({ 'muscle-band': 3 }, data, { luck: 0, level: 20, zone: 2, types: ['grass'] }, 1)
    expect(o.has('muscle-band')).toBe(false)
    expect([...o.values()].reduce((a, x) => a + x, 0)).toBeCloseTo(1, 9)
  })
  test('si prende il migliore delle scelte, e niente se non serve', () => {
    const odds = new Map([['a', 0.5], ['b', 0.5]])
    const g = (k: string) => (k === 'a' ? 2 : 1)
    expect(takenOf(odds, g, 1)).toEqual({ a: 0.5, b: 0.5 })
    const two = takenOf(odds, g, 2)
    expect(two.a).toBeCloseTo(0.75, 9)
    expect(two.b).toBeCloseTo(0.25, 9)
    expect(takenOf(odds, k => (k === 'a' ? 1 : -1))).toEqual({ a: 0.5 })
  })
  test('copie attese nelle statistiche, al più fino al massimo', () => {
    const s0 = buildStats(base, data, 'damage')!
    const half = buildStats(withMapPicks(base, [{ gifts: { 'scope-lens': 0.5 } }]), data, 'damage')!
    expect(half.critChance - s0.critChance).toBeCloseTo(0.025, 9)
    // muscle-band: 2 nella build, massimo 3 → al più una copia in più
    const one = buildStats(withMapPicks(base, [{ gifts: { 'muscle-band': 1 } }]), data, 'damage')!
    const lots = buildStats(withMapPicks(base, [{ gifts: { 'muscle-band': 2.5 } }]), data, 'damage')!
    expect(lots.physical).toBeCloseTo(one.physical, 9)
    expect(addGifts({ a: 1 }, { a: 0.5, b: 1 }, 2)).toEqual({ a: 2, b: 2 })
    expect(collectEffects(withMapPicks(base, [{ gifts: { 'scope-lens': 1 } }]), data, 'damage').unmodeled.some(u => u.source.includes('strumento'))).toBe(false)
  })
})

describe('Grido di Rhydon', () => {
  const tab = pressureTable(data, 'prato') as PressureTable
  const inp = (o: Partial<PressureInput> = {}): PressureInput => ({
    clearDps: 0, taken: 1, heal: 0, meterDps: 0, bossDps: 1, mitigate: raw => raw,
    stats: { maxHp: 100, shieldMax: 0, evasion: 0, difficulty: 1, enemyAmount: 1, eliteSpawn: 1 }, ...o,
  })
  test('guardiano più forte nella zona delle grida, le altre uguali', () => {
    const g = guardianOf(withMapPicks(base, [{ rhydon: 2 }]))
    expect(g.guardian![0]).toEqual({ hp: 1.6, dmg: 1.24 })
    const f0 = tab.guardians![0]!, f1 = tab.guardians![1]!
    expect(guardianSeconds(data, tab, f0, 0, inp(g))).toBeGreaterThan(guardianSeconds(data, tab, f0, 0, inp()))
    expect(guardianSeconds(data, tab, f1, 0, inp(g))).toBe(guardianSeconds(data, tab, f1, 0, inp()))
    // colpi: × danno del grido (qui tra il minimo e il tetto in PS: PS grandi, colpi senza tetto)
    const big = { stats: { maxHp: 1e9, shieldMax: 0, evasion: 0, difficulty: 1, enemyAmount: 1, eliteSpawn: 1 } }
    const h0 = bossBiggestHit(data, tab, f0, 0, inp(big)), h1 = bossBiggestHit(data, tab, f0, 0, inp({ ...big, ...g }))
    expect(h0).not.toBeNull()
    expect(h1! / h0!).toBeGreaterThanOrEqual(1)
  })
})
