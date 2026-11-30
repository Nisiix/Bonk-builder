import { describe, test, expect } from 'vitest'
import { FILL_K, RESERVE, STAGE2_PASSES, STAGE2_TOP, TOP, compactBuild, fillInsert, fillJobs, jobsOf, mergeMeta, mergeRankings, parseArgs, place, rank, secsByMode, stage2Jobs } from '../../scripts/analysis/rankings'
import type { RankMeta } from '../../scripts/analysis/rankings'
import { fingerprints } from '../../scripts/analysis/fingerprints'
import { parseRankings } from '../../src/rankings'
import { fixtureData } from '../fixtures/game-data.fixture'
import type { RankEntry, Rankings } from '../../src/rankings'

const e = (mon: string, score: number): RankEntry => ({ mon, score, axes: { dps: 1, ehp: 1, clear: 1 }, unmodeled: 0 })
const part = (byTier: Rankings['maps'][string], o: Partial<Rankings> = {}): Rankings =>
  ({ dataVersion: 'v1', generatedAt: '2026-01-01T00:00:00.000Z', level: 40, candidates: 2, maps: { prato: byTier }, ...o })

describe('script della classifica: argomenti', () => {
  test('predefinito: tutti i livelli in data/rankings.json', () => {
    expect(parseArgs(['extra.json', '6'])).toEqual({
      pos: ['extra.json', '6'], tiers: null, maps: null, out: 'data/rankings.json', merge: null, top2: STAGE2_TOP, passes: STAGE2_PASSES, single: false, fill: null, k: FILL_K,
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

describe('script della classifica: riempimento (--fill)', () => {
  const lv = (mon: string, score: number, level: number): RankEntry => ({ ...e(mon, score), level })
  const cell = (damage: RankEntry[], survival: RankEntry[] = [], speed: RankEntry[] = []) => ({ survival, speed, damage })
  const file = (): Rankings => ({
    dataVersion: 'v1', generatedAt: '2026-01-01T00:00:00.000Z', level: 40, candidates: 9,
    maps: {
      prato: { '0': cell([lv('a', 9, 100), lv('b', 8, 90), lv('c', 7, 80)], [lv('s', 5, 60)]), '2': cell([lv('a', 6, 110)]) },
      bosco: { '0': cell([lv('x', 9, 120), lv('a', 4, 95), lv('y', 3, 70)], [lv('t', 4, 50)]), '2': cell([lv('z', 5, 130)]) },
    },
  })
  test('argomenti: --fill e --k', () => {
    expect(parseArgs(['--fill', 'r.json', '4', '--k', '3', '--out', 'o.json'])).toMatchObject({ fill: 'r.json', k: 3, pos: ['4'], out: 'o.json' })
    expect(() => parseArgs(['--fill'])).toThrow()
    expect(() => parseArgs(['--fill', 'r.json', '--k', '0'])).toThrow()
  })
  test('calcoli: i primi k di ogni mappa mancanti dalle altre, dal livello della voce migliore; Sopravvivenza solo al livello 0', () => {
    const jobs = fillJobs(file(), 2).map(j => `${j.map}:${j.tier}:${j.objective}:${j.mon}:${j.level}`)
    // livello 0, KO: U = {a, b, x}; prato manca x, bosco manca b (a c'è già)
    expect(jobs).toEqual(['prato:0:survival:t:50', 'bosco:0:survival:s:60', 'prato:0:damage:x:120', 'bosco:0:damage:b:90', 'prato:2:damage:z:130', 'bosco:2:damage:a:110'])
    // filtri di livello e mappa; con k = 1 solo i primi
    // k = 1, livello 0, solo bosco: KO U = {a, x}, già tutti in bosco; Sopravvivenza manca s
    expect(fillJobs(file(), 1, [0], ['bosco']).map(j => `${j.objective}:${j.mon}`)).toEqual(['survival:s'])
  })
  test('unione: la voce entra dove si classifica, al più TOP; conteggio delle voci nuove; il file di partenza non cambia', () => {
    const r = file(), snap = JSON.stringify(r)
    const row = (mon: string, map: string, tier: number, objective: 'damage' | 'survival', score: number) =>
      ({ mon, map, tier, objective, score, axes: { dps: 1.4, ehp: 1, clear: 1 }, unmodeled: 0, level: 77, kos: 10.6, survivedSec: 100.2, completed: true })
    const { out, changed } = fillInsert(r, [row('x', 'prato', 0, 'damage', 7.5), row('b', 'bosco', 0, 'damage', 1), row('t', 'prato', 0, 'survival', 6)])
    expect(out.maps.prato!['0']!.damage.map(x => x.mon)).toEqual(['a', 'b', 'x', 'c'])
    expect(out.maps.prato!['0']!.damage[2]).toMatchObject({ level: 77, kos: 11, survivedSec: 100, completed: true, axes: { dps: 1 } })
    expect(out.maps.bosco!['0']!.damage.map(x => x.mon)).toEqual(['x', 'a', 'y', 'b'])
    // Sopravvivenza del livello 0 copiata negli altri livelli della mappa
    expect(out.maps.prato!['2']!.survival.map(x => x.mon)).toEqual(['t', 's'])
    expect(changed).toEqual({ '0/damage': 2, '0/survival': 1 })
    expect(JSON.stringify(r)).toBe(snap)
    // lista piena: entra solo chi supera l'ultimo
    const full: Rankings = { ...r, maps: { prato: { '0': cell(Array.from({ length: TOP }, (_, i) => e(`m${String(i).padStart(2, '0')}`, 100 - i))) } } }
    const low = fillInsert(full, [row('w', 'prato', 0, 'damage', 0)]), high = fillInsert(full, [row('w', 'prato', 0, 'damage', 99.5)])
    expect(low.changed['0/damage']).toBe(0)
    expect(low.out.maps.prato!['0']!.damage).toHaveLength(TOP)
    expect(high.changed['0/damage']).toBe(1)
    expect(high.out.maps.prato!['0']!.damage.map(x => x.mon).slice(0, 3)).toEqual(['m00', 'w', 'm01'])
    expect(high.out.maps.prato!['0']!.damage.at(-1)!.mon).toBe('m23')
  })
})

describe('script della classifica: build salvate e riserva', () => {
  const b = { monKey: 'bulbasaur', level: 40, map: 'prato', labMax: true, moves: ['razor-leaf'], unions: [] as [string, string][], items: {}, relics: [], vitamins: {} }
  const row = (mon: string, objective: 'damage' | 'speed' | 'survival', score: number, tier = 0) =>
    ({ mon, map: 'prato', tier, objective, score, axes: { dps: 1, ehp: 1, clear: 1 }, unmodeled: 0, level: 40, build: { ...b, monKey: mon }, fusions: [], start: 50, screenScore: score / 2 })
  test('place: sostituisce la voce dello stesso Pokémon, toglie, tiene TOP + RESERVE', () => {
    const top = Array.from({ length: TOP }, (_, i) => e(`m${String(i).padStart(2, '0')}`, 100 - i))
    const res = [e('r1', 50), e('r2', 40)]
    const p = place(top, res, [{ ...e('m05', 10), level: 7 }, e('nuovo', 99.5)], new Set(['m00']))
    expect(p.top.slice(0, 2).map(x => x.mon)).toEqual(['nuovo', 'm01'])
    expect(p.entered).toEqual(['nuovo', 'r1'])
    expect(p.reserve.find(x => x.mon === 'm05')).toMatchObject({ score: 10, level: 7 })
    expect(p.top.length + p.reserve.length).toBe(TOP + 3 - 1)
    const many = Array.from({ length: TOP + RESERVE + 5 }, (_, i) => e(`x${i}`, -i))
    expect(place([], [], many).reserve).toHaveLength(RESERVE)
  })
  test('rank: build, fusioni, livello di partenza e punteggio del vaglio nelle voci; riserva oltre le prime TOP (Sopravvivenza solo al livello 0)', () => {
    const rows = Array.from({ length: TOP + 3 }, (_, i) => row(`p${String(i).padStart(2, '0')}`, 'damage', 100 - i))
      .concat([row('s', 'survival', 1), row('t2', 'damage', 5, 2)])
    const { out, reserve } = rank(fixtureData, rows, ['prato'], [0, 2], 30, { fourthSlot: true, labMax: true, levelFromRun: true, passes: 1, top2: 40 })
    const first = out.maps.prato!['0']!.damage[0]!
    expect(first).toMatchObject({ mon: 'p00', start: 50, screenScore: 50, fusions: [], build: { monKey: 'p00' } })
    expect(out.maps.prato!['0']!.damage).toHaveLength(TOP)
    expect(reserve.prato!['0']!.damage.map(x => x.mon)).toEqual(['p25', 'p26', 'p27'])
    expect(out.maps.prato!['2']!.survival).toEqual(out.maps.prato!['0']!.survival)
    expect(reserve.prato!['2']!.survival).toEqual([])
    expect(out.request).toEqual({ fourthSlot: true, labMax: true, levelFromRun: true, passes: 1, top2: 40 })
    // il file con le build si legge nell'app, come quello vecchio senza
    const raw = JSON.parse(JSON.stringify({ ...out, dataVersion: fixtureData.version, maps: { prato: { '0': { survival: [], speed: [], damage: [{ ...first, mon: 'bulbasaur', build: b }] } } } }))
    expect(parseRankings(raw, fixtureData)?.maps.prato!['0']!.damage[0]!.build).toEqual(b)
    // la build salvata tiene le benedizioni scelte (Round 12); quelle di prima restano valide senza
    const bb = { ...b, blessings: [{ keys: { damage: 2.1 }, porygon: { gain: { area: 1 }, loss: { xpGain: 1 } } }] }
    const rawB = JSON.parse(JSON.stringify({ ...raw, maps: { prato: { '0': { survival: [], speed: [], damage: [{ ...first, mon: 'bulbasaur', build: bb }] } } } }))
    expect(parseRankings(rawB, fixtureData)?.maps.prato!['0']!.damage[0]!.build).toEqual(bb)
    const old = { ...raw, request: undefined, maps: { prato: { '0': { survival: [], speed: [], damage: [e('bulbasaur', 1)] } } } }
    expect(parseRankings(old, fixtureData)).not.toBeNull()
  })
  test('rank: gli altri Pokémon dopo le prime TOP (ricerca completa, poi vaglio rapido), senza build', () => {
    const rows = Array.from({ length: TOP + 2 }, (_, i) => row(`p${String(i).padStart(2, '0')}`, 'damage', 100 - i))
    const screen = [row('p00', 'damage', 1), row('q1', 'damage', 3), row('q2', 'damage', 4), row('q3', 'speed', 2), row('qs', 'survival', 1)]
    const { out } = rank(fixtureData, rows, ['prato'], [0, 2], 30, undefined, screen)
    const oth = out.others!.prato!['0']!
    expect(oth.damage!.map(x => x.mon)).toEqual(['p25', 'p26', 'q2', 'q1'])
    expect(oth.damage![0]).toEqual({ mon: 'p25', score: 75, axes: { dps: 1, ehp: 1, clear: 1 }, unmodeled: 0 })
    expect(oth.damage![2]!.quick).toBe(true)
    expect(oth.speed!.map(x => x.mon)).toEqual(['q3'])
    // Sopravvivenza: quella del livello 0 anche al 2
    expect(out.others!.prato!['2']!.survival).toEqual(oth.survival)
    expect(oth.survival!.map(x => x.mon)).toEqual(['qs'])
    // unione delle parti: come le liste
    const a = rank(fixtureData, rows, ['prato'], [0], 30, undefined, screen).out
    const b2 = rank(fixtureData, rows.filter(r => r.objective !== 'survival'), ['prato'], [2], 30, undefined, screen.filter(r => r.objective !== 'survival')).out
    const m = mergeRankings([b2, a])
    expect(m.others!.prato!['2']!.survival).toEqual(oth.survival)
    // nell'app: si tolgono i Pokémon che i dati non conoscono, la classifica resta valida
    const raw = JSON.parse(JSON.stringify({ ...out, dataVersion: fixtureData.version, maps: { prato: { '0': { survival: [], speed: [], damage: [] } } }, others: { prato: { '0': { damage: [{ ...oth.damage![0]!, mon: 'bulbasaur' }, oth.damage![2]] } } } }))
    expect(parseRankings(raw, fixtureData)?.others!.prato!['0']!.damage!.map(x => x.mon)).toEqual(['bulbasaur'])
  })
  test('build salvate compatte: numeri a 4 decimali, attese nulle tolte', () => {
    const bb = { ...b, level: 40, blessings: [{ keys: { damage: 2.123456789, area: 0.00001 }, porygon: { gain: { area: 1 }, loss: { xpGain: 0.00002 } } }], mapPicks: [{ gifts: { 'scope-lens': 0.333333333, x: 1e-7 }, rhydon: 2 }] }
    expect(compactBuild(bb)).toEqual({ ...b, level: 40, blessings: [{ keys: { damage: 2.1235 }, porygon: { gain: { area: 1 }, loss: {} } }], mapPicks: [{ gifts: { 'scope-lens': 0.3333 }, rhydon: 2 }] })
  })
  test('fill: chi è spinto fuori dalle prime TOP passa nella riserva', () => {
    const r = part({ '0': { survival: [], speed: [], damage: Array.from({ length: TOP }, (_, i) => e(`m${String(i).padStart(2, '0')}`, 100 - i)) } })
    const { out, reserve } = fillInsert(r, [row('w', 'damage', 1000)])
    expect(out.maps.prato!['0']!.damage[0]!.mon).toBe('w')
    expect(reserve.prato!['0']!.damage.map(x => x.mon)).toEqual(['m24'])
  })
  test('unione dei dati dell\'aggiornamento: riserve per livello, impronte uguali', () => {
    const fp = fingerprints(fixtureData)
    const m = (tier: string, at: string): RankMeta => ({ dataVersion: 'v1', generatedAt: at, fingerprints: fp, mons: ['a'], reserve: { prato: { [tier]: { survival: [], speed: [], damage: [e('a', 1)] } } }, timing: { screen: { damage: 2 }, full: { damage: 20 } } })
    const u = mergeMeta([m('0', '2026-01-01'), m('2', '2026-01-02')])
    expect(Object.keys(u.reserve.prato!)).toEqual(['0', '2'])
    expect(u.generatedAt).toBe('2026-01-02')
    expect(() => mergeMeta([m('0', 'x'), { ...m('2', 'y'), fingerprints: fingerprints({ ...fixtureData, items: [] }) }])).toThrow()
  })
})
