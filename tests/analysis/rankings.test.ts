import { describe, test, expect } from 'vitest'
import { mergeRankings, parseArgs } from '../../scripts/analysis/rankings'
import type { RankEntry, Rankings } from '../../src/rankings'

const e = (mon: string, score: number): RankEntry => ({ mon, score, axes: { dps: 1, ehp: 1, clear: 1 }, unmodeled: 0 })
const part = (byTier: Rankings['maps'][string], o: Partial<Rankings> = {}): Rankings =>
  ({ dataVersion: 'v1', generatedAt: '2026-01-01T00:00:00.000Z', level: 40, candidates: 2, maps: { prato: byTier }, ...o })

describe('script della classifica: argomenti', () => {
  test('predefinito: tutti i livelli in data/rankings.json', () => {
    expect(parseArgs(['extra.json', '6'])).toEqual({ pos: ['extra.json', '6'], tiers: null, out: 'data/rankings.json', merge: null })
  })
  test('--tier e --out; --merge raccoglie i file', () => {
    expect(parseArgs(['extra.json', '--tier', '0,2', '--out', 'p.json'])).toMatchObject({ pos: ['extra.json'], tiers: [0, 2], out: 'p.json' })
    expect(parseArgs(['--merge', 'a.json', 'b.json', '--out', 'r.json'])).toMatchObject({ merge: ['a.json', 'b.json'], out: 'r.json' })
    expect(() => parseArgs(['x', '--tier', 'uno'])).toThrow()
    expect(() => parseArgs(['x', '--out'])).toThrow()
  })
})

describe('script della classifica: unione delle parti', () => {
  test('livelli uniti in ordine; la Sopravvivenza del livello 0 va in ogni livello', () => {
    const t0 = part({ '0': { survival: [e('a', 3)], speed: [e('b', 1)], damage: [e('a', 2)] } })
    const t2 = part({ '2': { survival: [], speed: [e('a', 1)], damage: [e('b', 2)] } }, { generatedAt: '2026-01-02T00:00:00.000Z' })
    const m = mergeRankings([t2, t0])
    expect(Object.keys(m.maps.prato!)).toEqual(['0', '2'])
    expect(m.maps.prato!['2']!.survival).toEqual([e('a', 3)])
    expect(m.maps.prato!['2']!.speed).toEqual([e('a', 1)])
    expect(m.generatedAt).toBe('2026-01-02T00:00:00.000Z')
  })
  test('parti di dati diversi o con lo stesso livello: errore', () => {
    const t0 = part({ '0': { survival: [], speed: [], damage: [] } })
    expect(() => mergeRankings([t0, { ...t0, dataVersion: 'v2', maps: {} }])).toThrow()
    expect(() => mergeRankings([t0, t0])).toThrow()
    expect(() => mergeRankings([])).toThrow()
  })
})
