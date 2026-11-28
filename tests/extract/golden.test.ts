import { describe, test, expect } from 'vitest'
import { pickGoldenMons, pickFusionPairs, generateGolden, GOLDEN_LEVELS, type Caller } from '../../scripts/extract/golden'
import { FnHandle } from '../../scripts/extract/serve-and-load'
import type { Extraction } from '../../scripts/extract/extract'
import { fixtureData } from '../fixtures/game-data.fixture'
import { computeBaseStats, classBias } from '../../src/engine/stats'
import type { Mon } from '../../src/engine/types'

const mons = (n: number): Mon[] => Array.from({ length: n }, (_, i) => ({ ...fixtureData.mons[0]!, key: `m${String(i).padStart(3, '0')}` }))

describe('scelta dei casi', () => {
  test('30 Pokémon distribuiti e deterministici', () => {
    const a = pickGoldenMons(mons(151)), b = pickGoldenMons(mons(151))
    expect(a).toHaveLength(30); expect(a).toEqual(b)
    expect(new Set(a.map(m => m.key)).size).toBe(30)
    expect(a[0]!.key).toBe('m000'); expect(a.at(-1)!.key).toBe('m150')
    expect(pickGoldenMons(mons(5))).toHaveLength(5)
  })
  test('livelli', () => expect(GOLDEN_LEVELS).toEqual([0, 10, 25, 40]))
  test('40 coppie: prima le firme, poi coppie deterministiche, senza ripetizioni', () => {
    const pairs = pickFusionPairs(fixtureData, 40)
    expect(pairs).toEqual(pickFusionPairs(fixtureData, 40))
    expect(pairs[0]).toEqual(['razor-leaf', 'solar-beam'])
    expect(new Set(pairs.map(p => p.join('+'))).size).toBe(pairs.length)
    expect(pairs.every(([a, b]) => a !== b)).toBe(true)
    expect(pairs.length).toBe(40)
  })
  test('meno di 40 coppie possibili: errore esplicito', () => {
    const few = { ...fixtureData, fusions: [], moves: fixtureData.moves.slice(0, 5) }
    expect(() => pickFusionPairs(few)).toThrow(/10 coppie.*almeno 40/)
    expect(pickFusionPairs(few, 40, 10)).toHaveLength(10)
  })
})

describe('generateGolden con un chiamante finto', () => {
  // Le "funzioni originali" qui sono quelle del motore: serve solo a provare il cablaggio.
  const statsFn = (m: Mon, l: number) => computeBaseStats(m, l)
  const classFn = (m: Mon) => classBias(m)
  const resolver = (a: string, b: string) => {
    const sig = fixtureData.fusions.find(f => f.kind === 'signature' && f.moves && ((f.moves[0] === a && f.moves[1] === b) || (f.moves[0] === b && f.moves[1] === a)))
    return sig ?? { key: 'glitch-x', kind: 'glitch' }
  }
  const noise = () => 42
  const table = [noise, statsFn, classFn, resolver]
  const call: Caller = async (fn, args) => (table[fn.id] as (...a: unknown[]) => unknown)(...args)
  const ex = {
    data: fixtureData,
    warnings: [],
    raw: { mons: new Map(fixtureData.mons.map(m => [m.key, m as unknown as Record<string, unknown>])), moves: new Map(fixtureData.moves.map(m => [m.key, m as unknown as Record<string, unknown>])) },
    functions: table.map((f, i) => ({ file: i === 3 ? 'machine-1.js' : 'stats-1.js', path: `f${i}`, fn: new FnHandle(i, f.name, f.length) })),
  } satisfies Extraction

  test('trova le funzioni e produce i casi', async () => {
    const g = await generateGolden(call, ex, { minStats: 16 })
    expect(g.stats).toHaveLength(fixtureData.mons.length * 4)
    const c = g.stats[0]!
    expect(c.mon).toEqual(fixtureData.mons[0]); expect(c.level).toBe(0)
    expect(c.out.maxHp).toBe(computeBaseStats(fixtureData.mons[0]!, 0).maxHp)
    expect(c.out).not.toHaveProperty('typeBoost')
    expect(c.cls).toBe(classBias(fixtureData.mons[0]!))
    expect(g.fusion[0]).toEqual({ a: 'razor-leaf', b: 'solar-beam', fusionKey: 'fu-1' })
    expect(g.fusion.some(f => f.fusionKey === 'glitch-x')).toBe(true)
  })

  test('fallisce in modo chiaro se la funzione statistiche non c\'è', async () => {
    const onlyNoise = { ...ex, functions: [ex.functions[0]!] }
    await expect(generateGolden(call, onlyNoise, { minStats: 16 })).rejects.toThrow(/funzione delle statistiche non trovata/)
  })

  test('meno di 30 casi statistiche: errore esplicito', async () => {
    await expect(generateGolden(call, ex)).rejects.toThrow(/16 casi.*almeno 30/)
  })

  test('una probe che va in timeout viene saltata e segnalata', async () => {
    const logs: string[] = []
    const slow: Caller = async (fn, args) => {
      if (fn.id === 0) throw new Error('timeout dopo 5000 ms')
      return call(fn, args)
    }
    const g = await generateGolden(slow, ex, { minStats: 16, log: m => logs.push(m) })
    expect(g.stats.length).toBe(16)
    expect(logs.some(l => /stats-1\.js:f0.*timeout/.test(l))).toBe(true)
  })
})
