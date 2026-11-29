import { describe, test, expect } from 'vitest'
import { STAGE2_PASSES, STAGE2_TOP, TOP, jobsOf, mergeRankings, parseArgs, secsByMode, stage2Jobs } from '../../scripts/analysis/rankings'
import type { RankEntry, Rankings } from '../../src/rankings'

const e = (mon: string, score: number): RankEntry => ({ mon, score, axes: { dps: 1, ehp: 1, clear: 1 }, unmodeled: 0 })
const part = (byTier: Rankings['maps'][string], o: Partial<Rankings> = {}): Rankings =>
  ({ dataVersion: 'v1', generatedAt: '2026-01-01T00:00:00.000Z', level: 40, candidates: 2, maps: { prato: byTier }, ...o })

describe('script della classifica: argomenti', () => {
  test('predefinito: tutti i livelli in data/rankings.json', () => {
    expect(parseArgs(['extra.json', '6'])).toEqual({
      pos: ['extra.json', '6'], tiers: null, maps: null, out: 'data/rankings.json', merge: null, top2: STAGE2_TOP, passes: STAGE2_PASSES, single: false,
    })
  })
  test('--tier e --out; --merge raccoglie i file', () => {
    expect(parseArgs(['extra.json', '--tier', '0,2', '--out', 'p.json'])).toMatchObject({ pos: ['extra.json'], tiers: [0, 2], out: 'p.json' })
    expect(parseArgs(['--merge', 'a.json', 'b.json', '--out', 'r.json'])).toMatchObject({ merge: ['a.json', 'b.json'], out: 'r.json' })
    expect(() => parseArgs(['x', '--tier', 'uno'])).toThrow()
    expect(() => parseArgs(['x', '--out'])).toThrow()
  })
  test('due fasi: --map, --top2 (almeno TOP), --passes, --single', () => {
    expect(parseArgs(['x', '--map', 'prato,bosco', '--top2', '30', '--passes', '0', '--single'])).toMatchObject({ maps: ['prato', 'bosco'], top2: 30, passes: 0, single: true })
    expect(() => parseArgs(['x', '--top2', String(TOP - 1)])).toThrow()
    expect(() => parseArgs(['x', '--passes', '-1'])).toThrow()
    expect(() => parseArgs(['x', '--map', ''])).toThrow()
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

describe('script della classifica: due fasi', () => {
  test('calcoli di un Pokémon: ogni mappa e livello, la Sopravvivenza solo al livello 0', () => {
    const j = jobsOf('a', ['prato', 'bosco'], [0, 2])
    expect(j).toHaveLength(2 * (3 + 2))
    expect(j.filter(x => x.objective === 'survival').map(x => x.tier)).toEqual([0, 0])
  })
  test('ricerca completa: i migliori n del vaglio per mappa, livello e modalità, dal livello del vaglio', () => {
    const row = (mon: string, map: string, objective: 'damage' | 'speed', score: number, level: number) =>
      ({ mon, map, tier: 0, objective, score, axes: { dps: 1, ehp: 1, clear: 1 }, unmodeled: 0, level })
    const screen = [
      row('a', 'prato', 'damage', 3, 90), row('b', 'prato', 'damage', 5, 80), row('c', 'prato', 'damage', 1, 70),
      row('a', 'bosco', 'damage', 1, 60), row('c', 'bosco', 'damage', 2, 50), row('c', 'prato', 'speed', 9, 20),
    ]
    const jobs = stage2Jobs(screen, 2)
    expect(jobs.filter(j => j.map === 'prato' && j.objective === 'damage').map(j => j.mon).sort()).toEqual(['a', 'b'])
    expect(jobs.filter(j => j.map === 'bosco').map(j => j.mon).sort()).toEqual(['a', 'c'])
    expect(jobs.find(j => j.mon === 'b')!.level).toBe(80)
    expect(jobs).toHaveLength(5)
    // i più lunghi prima: KO dal livello più alto, Speedrun per ultimo
    expect(jobs.map(j => `${j.mon}:${j.objective}:${j.level}`)).toEqual(['a:damage:90', 'b:damage:80', 'a:damage:60', 'c:damage:50', 'c:speed:20'])
  })
  test('registro: secondi di calcolo per modalità (senza tempo: 0)', () => {
    const row = (objective: 'damage' | 'speed' | 'survival', ms?: number) =>
      ({ mon: 'a', map: 'prato', tier: 0, objective, score: 1, axes: { dps: 1, ehp: 1, clear: 1 }, unmodeled: 0, level: 1, ...(ms === undefined ? {} : { ms }) })
    expect(secsByMode([row('damage', 1500), row('damage', 2600), row('speed', 900), row('survival')])).toBe('survival 0 s, speed 1 s, damage 4 s')
  })
})
