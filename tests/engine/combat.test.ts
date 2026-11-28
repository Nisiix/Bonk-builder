import { describe, test, expect } from 'vitest'
import {
  ARMOR_IS_ESTIMATED, FUSION_IS_ESTIMATED, UNION_BONUS_UNMODELED, UNION_DAMAGE_MULT,
  armorReduction, effectiveHp, fusionDps, moveDps, resolveFusion, unionMoveDps,
} from '../../src/engine/combat'
import { computeBaseStats } from '../../src/engine/stats'
import type { GameData, Mon, MoveDef, StatBlock } from '../../src/engine/types'
import { fixtureData as data } from '../fixtures/game-data.fixture'
import { loadGolden } from '../golden/load'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const mv = (k: string): MoveDef => {
  const m = data.moves.find(x => x.key === k)
  if (!m) throw new Error(`mossa di test mancante: ${k}`)
  return m
}
const flat: Mon = { key: 't', name: 'T', types: ['normal'], base: { hp: 50, atk: 50, def: 50, spa: 50, spd: 50, spe: 50 }, learnable: [] }
const stats: StatBlock = computeBaseStats(flat, 0)
const ctx = { typeChart: data.typeChart }

describe('resolveFusion', () => {
  test('firma', () => expect(resolveFusion(mv('razor-leaf'), mv('solar-beam'), data.fusions).key).toBe('fu-1'))
  test('firma in ordine inverso', () => expect(resolveFusion(mv('solar-beam'), mv('razor-leaf'), data.fusions).key).toBe('fu-1'))
  test('reazione tra tipi (in entrambi gli ordini)', () => {
    expect(resolveFusion(mv('ember'), mv('bubble'), data.fusions).key).toBe('re-steam')
    expect(resolveFusion(mv('bubble'), mv('ember'), data.fusions).key).toBe('re-steam')
  })
  test('la firma ha la precedenza sulla reazione', () => {
    // water-gun + bite è firma fu-2
    expect(resolveFusion(mv('water-gun'), mv('bite'), data.fusions).key).toBe('fu-2')
  })
  test('tipo uguale', () => expect(resolveFusion(mv('razor-leaf'), mv('vine-whip'), data.fusions).key).toBe('ty-grass'))
  test('tipo condiviso tramite type2', () => {
    // rain-dance (water/electric) + water-gun condividono water, ma water+water non ha fusione di tipo → glitch
    expect(resolveFusion(mv('rain-dance'), mv('water-gun'), data.fusions).key).toBe('glitch')
  })
  test('glitch', () => expect(resolveFusion(mv('tackle'), mv('bite'), data.fusions).key).toBe('glitch'))
  test('deterministico: prima in ordine dati', () => {
    const f = [...data.fusions]
    const dup = { ...data.fusions.find(x => x.key === 'ty-grass')!, key: 'ty-grass-2' }
    expect(resolveFusion(mv('razor-leaf'), mv('vine-whip'), [...f, dup]).key).toBe('ty-grass')
  })
  test('senza glitch lancia un errore chiaro', () => {
    expect(() => resolveFusion(mv('tackle'), mv('bite'), data.fusions.filter(x => x.kind !== 'glitch'))).toThrow(/glitch/i)
  })
})

describe('golden fusioni', () => {
  const golden = loadGolden<{ a: string; b: string; fusionKey: string }[]>('fusion')
  const gdPath = join(__dirname, '../../data/game-data.json')
  const real: GameData | null = existsSync(gdPath) ? JSON.parse(readFileSync(gdPath, 'utf8')) : null
  test.skipIf(!golden || !real)('golden fusioni', () => {
    for (const c of golden!) {
      const a = real!.moves.find(m => m.key === c.a)!
      const b = real!.moves.find(m => m.key === c.b)!
      expect(resolveFusion(a, b, real!.fusions).key).toBe(c.fusionKey)
    }
  })
})

describe('moveDps', () => {
  test('formula di base', () => {
    const m = mv('razor-leaf') // dmg 12, cd 1.2, power 100 nel fixture? calcolato dalla formula
    const expected = m.dmg * m.power / 100 * stats.damage * stats.physical * (1 + stats.critChance * (stats.critDamage - 1))
      * Math.max(1, m.count + stats.projectiles) * stats.attackSpeed / m.cd
    expect(moveDps(m, stats, ctx)).toBeCloseTo(expected)
  })
  test('classe: usa il moltiplicatore della classe della mossa, non il bias del mon', () => {
    const s = { ...stats, physical: 1.3, special: 0.9 }
    const phys = mv('razor-leaf')
    const spec: MoveDef = { ...phys, cls: 'special' }
    expect(moveDps(phys, s, ctx) / moveDps(spec, s, ctx)).toBeCloseTo(1.3 / 0.9)
  })
  test('crit atteso', () => {
    const m = mv('razor-leaf')
    const a = moveDps(m, { ...stats, critChance: 0, critDamage: 2 }, ctx)
    const b = moveDps(m, { ...stats, critChance: 0.5, critDamage: 2 }, ctx)
    expect(b / a).toBeCloseTo(1.5)
  })
  test('count + projectiles moltiplicano, minimo 1', () => {
    const m = mv('tackle')
    const one = moveDps({ ...m, count: 0 }, { ...stats, projectiles: 0 }, ctx)
    expect(one).toBeCloseTo(moveDps({ ...m, count: 1 }, { ...stats, projectiles: 0 }, ctx))
    expect(moveDps({ ...m, count: 1 }, { ...stats, projectiles: 2 }, ctx) / one).toBeCloseTo(3)
  })
  test('typeBoost del tipo della mossa', () => {
    const m = mv('ember')
    const base = moveDps(m, stats, ctx)
    expect(moveDps(m, { ...stats, typeBoost: { fire: 1.5 } }, ctx) / base).toBeCloseTo(1.5)
    expect(moveDps(m, { ...stats, typeBoost: { water: 1.5 } }, ctx)).toBeCloseTo(base)
  })
  test('tabella dei tipi con bersaglio: super efficace applicato solo se chart > 1', () => {
    const m = mv('ember') // fire vs grass = 2, vs water = 0.5
    const s = { ...stats, superEffective: 1.2 }
    const base = moveDps(m, s, ctx)
    expect(moveDps(m, s, { ...ctx, targetTypes: ['grass'] }) / base).toBeCloseTo(2 * 1.2)
    expect(moveDps(m, s, { ...ctx, targetTypes: ['water'] }) / base).toBeCloseTo(0.5)
    expect(moveDps(m, s, { ...ctx, targetTypes: ['normal'] }) / base).toBeCloseTo(1)
  })
  test('bersaglio doppio tipo: prodotto', () => {
    const m = mv('ember')
    const s = { ...stats, superEffective: 1 }
    expect(moveDps(m, s, { ...ctx, targetTypes: ['grass', 'water'] }) / moveDps(m, s, ctx)).toBeCloseTo(1)
  })
  test('cd zero non produce Infinity/NaN', () => {
    expect(Number.isFinite(moveDps({ ...mv('tackle'), cd: 0 }, stats, ctx))).toBe(true)
  })
})

describe('armorReduction / effectiveHp', () => {
  test('stima dichiarata', () => expect(ARMOR_IS_ESTIMATED).toBe(true))
  test('monotona e in [0,1)', () => {
    let prev = -1
    for (const a of [0, 1, 5, 10, 50, 100, 1000, 1e6]) {
      const r = armorReduction(a)
      expect(r).toBeGreaterThanOrEqual(0)
      expect(r).toBeLessThan(1)
      expect(r).toBeGreaterThanOrEqual(prev)
      prev = r
    }
    expect(armorReduction(0)).toBe(0)
    expect(armorReduction(-50)).toBe(0)
  })
  test('EHP cresce con evasione', () => {
    expect(effectiveHp({ ...stats, evasion: 0.2 }, armorReduction)).toBeGreaterThan(effectiveHp(stats, armorReduction))
  })
  test('EHP cresce con armatura e scudo', () => {
    const base = effectiveHp(stats, armorReduction)
    expect(effectiveHp({ ...stats, armor: 50 }, armorReduction)).toBeGreaterThan(base)
    expect(effectiveHp({ ...stats, shieldMax: 30 }, armorReduction)).toBeCloseTo(base + 30 / (1 - armorReduction(stats.armor)) / (1 - Math.min(stats.evasion, 0.95)))
  })
  test('evasione limitata a 0.95 e niente divisione per zero', () => {
    const e = effectiveHp({ ...stats, evasion: 5 }, armorReduction)
    expect(Number.isFinite(e)).toBe(true)
    expect(Number.isFinite(effectiveHp({ ...stats, armor: 1 }, () => 1))).toBe(true)
  })
})

describe('fusioni e unioni', () => {
  test('fusionDps = 2 × (dps a + dps b) × power', () => {
    const f = data.fusions.find(x => x.key === 'fu-1')!
    const a = mv('razor-leaf'), b = mv('solar-beam')
    expect(fusionDps(f, a, b, stats, ctx)).toBeCloseTo(2 * (moveDps(a, stats, ctx) + moveDps(b, stats, ctx)) * f.power)
    const g = { ...f, power: 1.5 }
    expect(fusionDps(g, a, b, stats, ctx) / fusionDps(f, a, b, stats, ctx)).toBeCloseTo(1.5)
  })
  test('unione ×1.15 e costanti', () => {
    expect(UNION_DAMAGE_MULT).toBe(1.15)
    expect(unionMoveDps(mv('tackle'), stats, ctx)).toBeCloseTo(moveDps(mv('tackle'), stats, ctx) * 1.15)
    expect(FUSION_IS_ESTIMATED).toBe(true)
    expect(UNION_BONUS_UNMODELED).toBe("bonus dell'Unione non valutato")
  })
})
