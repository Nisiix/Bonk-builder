import { describe, test, expect } from 'vitest'
import { ENGINE_FILES, diffFingerprints, engineHash, fingerprints, hashOf, stableJson } from '../../scripts/analysis/fingerprints'
import { place } from '../../scripts/analysis/rankings'
import type { Job, RankMeta, Row, Task } from '../../scripts/analysis/rankings'
import {
  SWAP_EPS, SWAP_MARGIN, backfillBuilds, classify, fullEstimate, parseUpdateArgs, swapGain, swapVariants, updateRankings,
} from '../../scripts/analysis/rankings-update'
import { evaluate, validUnions } from '../../src/engine/objectives'
import type { Build, GameData, Objective } from '../../src/engine/types'
import type { RankEntry, Rankings } from '../../src/rankings'
import { fixtureData } from '../fixtures/game-data.fixture'

// Dati sintetici: la fixture con una seconda mappa (nemici solo machop) e numeri inventati.
const prato = fixtureData.maps![0]!
const data: GameData = { ...fixtureData, version: 'v1', maps: [prato, { ...prato, key: 'collina', enemies: [{ mon: 'machop', w: 1 }], bosses: ['machop'], guardians: [['machop'], ['machop'], ['machop']], sanctuary: { legendaries: ['machop'] } }] }
const OBJS: Objective[] = ['survival', 'speed', 'damage']

const band: Build = { monKey: 'bulbasaur', level: 40, map: 'prato', labMax: true, moves: ['razor-leaf', 'solar-beam', 'tackle'], unions: [['razor-leaf', 'solar-beam']], items: { 'muscle-band': 1 }, relics: [], vitamins: { calcium: 10 } }
const berry: Build = { ...band, items: { 'oran-berry': 2 } }

const entry = (mon: string, build: Build, objective: Objective, d: GameData, score?: number): RankEntry => ({
  mon, level: build.level, score: score ?? Number(evaluate(build, d, objective).total.toFixed(4)), axes: { dps: 1, ehp: 1, clear: 1 }, unmodeled: 0,
  build, fusions: validUnions(build, d).map(u => u.fusion.key),
})

/** Classifica di 2 mappe × livello 0: «usa» ha la fascia, «senza» no; `extra` voci in più per lista. */
function store(d: GameData, extra: (map: string, o: Objective) => { top?: RankEntry[]; reserve?: RankEntry[] } = () => ({})) {
  const maps: Rankings['maps'] = {}, reserve: Rankings['maps'] = {}
  for (const map of ['prato', 'collina']) {
    maps[map] = { '0': { survival: [], speed: [], damage: [] } }
    reserve[map] = { '0': { survival: [], speed: [], damage: [] } }
    for (const o of OBJS) {
      const x = extra(map, o)
      const p = place([], [], [entry('usa', { ...band, map }, o, d), entry('senza', { ...berry, map }, o, d), ...(x.top ?? [])])
      maps[map]!['0']![o] = p.top
      reserve[map]!['0']![o] = [...p.reserve, ...(x.reserve ?? [])]
    }
  }
  const rankings: Rankings = { dataVersion: d.version, generatedAt: '2026-01-01T00:00:00.000Z', level: 40, candidates: 2, maps, request: { fourthSlot: true, labMax: true, levelFromRun: true, passes: 1, top2: 40 } }
  const mons = [...new Set(Object.values(maps).flatMap(t => Object.values(t['0']!).flatMap(l => l.map(e => e.mon))))]
  const meta: RankMeta = { dataVersion: d.version, generatedAt: rankings.generatedAt, fingerprints: fingerprints(d), reserve, mons }
  return { rankings, meta, finals: mons }
}

/** Esecutore finto: registra i calcoli e dà a ogni Pokémon il punteggio di `scoreOf` (build della fascia). */
function fakeRun(scoreOf: (j: Job) => number) {
  const seen: { job: Job; fast: boolean }[] = []
  const run = async (tasks: Task[]): Promise<Row[]> => tasks.flatMap(t => t.jobs.map(job => {
    seen.push({ job, fast: t.fast })
    return { mon: job.mon, map: job.map, tier: job.tier, objective: job.objective, score: scoreOf(job), axes: { dps: 1, ehp: 1, clear: 1 }, unmodeled: 0, level: job.level, build: { ...band, map: job.map }, fusions: [], ms: 10 }
  }))
  return { run, seen }
}
const withItem = (d: GameData, item: GameData['items'][number]): GameData => ({ ...d, version: 'v2', items: [...d.items, item] })

describe('impronte dei dati', () => {
  test('la tabella delle benedizioni entra nell\'impronta del motore', () => {
    expect(ENGINE_FILES('.')).toContain('data/blessings.ts')
    expect(ENGINE_FILES('.')).toContain('src/engine/blessings.ts')
    expect(ENGINE_FILES('.')).toEqual(expect.arrayContaining(['data/map-elements.ts', 'src/engine/mapchoices.ts', 'src/engine/mapmods.ts', 'src/engine/learn.ts']))
    expect(engineHash('.')).toMatch(/^[0-9a-f]{16}$/)
  })
  test('JSON stabile: l\'ordine delle chiavi non conta', () => {
    expect(stableJson({ b: 1, a: [2, { d: 3, c: 4 }] })).toBe('{"a":[2,{"c":4,"d":3}],"b":1}')
    expect(hashOf({ x: 1, y: 2 })).toBe(hashOf({ y: 2, x: 1 }))
    expect(hashOf({ x: 1 })).not.toBe(hashOf({ x: 2 }))
  })
  test('differenze: elementi aggiunti, tolti e cambiati; la mappa cambia se cambia un Pokémon che vi compare; blocchi globali', () => {
    const a = fingerprints(data)
    const d2: GameData = {
      ...data,
      items: [...data.items.filter(i => i.key !== 'scope-lens').map(i => (i.key === 'muscle-band' ? { ...i, mods: [{ stat: 'physical' as const, add: 0.2 }] } : i)), { key: 'nuovo', name: 'x', desc: '', rarity: 1, mods: [], max: 1 }],
      mons: data.mons.map(m => (m.key === 'machop' ? { ...m, base: { ...m.base, hp: m.base.hp + 1 } } : m)),
      director: { ...data.director!, stageSeconds: data.director!.stageSeconds + 1 },
    }
    const df = diffFingerprints(a, fingerprints(d2))
    expect(df.same).toBe(false)
    expect(df.elements.items).toEqual({ added: ['nuovo'], removed: ['scope-lens'], changed: ['muscle-band'] })
    expect(df.elements.mons.changed).toEqual(['machop'])
    // collina ha machop tra i nemici, prato no
    expect(df.elements.maps.changed).toEqual(['collina'])
    expect(df.globals).toEqual(['director'])
    expect(diffFingerprints(a, fingerprints(data)).same).toBe(true)
    // il codice del motore si confronta solo se c'è da entrambe le parti
    expect(diffFingerprints(fingerprints(data, 'e1'), fingerprints(data, 'e2')).globals).toEqual(['engine'])
    expect(diffFingerprints(a, fingerprints(data, 'e2')).same).toBe(true)
  })
  test('classificazione: Pokémon nuovi, cambiati e tolti; mappe; scambi; usi; motivi del ricalcolo completo', () => {
    const d2: GameData = {
      ...data,
      mons: [...data.mons, { ...data.mons.find(m => m.key === 'machop')!, key: 'nuovo' }],
      relics: data.relics.map((r, i) => (i === 0 ? { ...r, params: { ...r.params, x: 1 } } : r)),
      fusions: [...data.fusions, { key: 'fu-firma', kind: 'signature', moves: ['karate-chop', 'bite'], type: 'fighting', cls: 'physical', cd: 3, power: 1, hits: 1, name: 'x', desc: '' }],
      vitamins: [...(data.vitamins ?? []), { key: 'vit-x', name: 'x', desc: '', stat: 'armor', per: 1, kind: 'add' }],
    }
    const c = classify(diffFingerprints(fingerprints(data), fingerprints(d2)), d2, ['bulbasaur', 'machop', 'nuovo'], ['bulbasaur', 'machop', 'squirtle'], ['bulbasaur', 'squirtle'])
    expect(c.newMons).toEqual(['nuovo'])
    // machop impara karate-chop e bite: la fusione firma nuova lo rifà (e anche «nuovo», che è già nuovo)
    expect(c.changedMons).toEqual(['machop'])
    expect(c.droppedMons).toEqual(['squirtle'])
    expect(c.swap.relics).toEqual([data.relics[0]!.key])
    expect(c.used.relics).toEqual([data.relics[0]!.key])
    expect(c.full).toEqual(['vitamina nuova: vit-x'])
    const reaction = { ...d2, vitamins: data.vitamins, fusions: [...data.fusions, { key: 'fu-r', kind: 'reaction' as const, pair: [['fire'], ['grass']] as GameData['fusions'][number]['pair'], type: 'fire' as const, cls: 'special' as const, cd: 3, power: 1, hits: 1, name: 'x', desc: '' }] }
    expect(classify(diffFingerprints(fingerprints(data), fingerprints(reaction)), reaction, [], [], []).full).toEqual(['fusione nuova non firma: fu-r'])
  })
})

describe('aggiornamento incrementale', () => {
  test('dati invariati: nessun calcolo', async () => {
    const s = store(data)
    const f = fakeRun(() => 0)
    const r = await updateRankings({ data, ...s, run: f.run })
    expect(r.status).toBe('unchanged')
    expect(f.seen).toEqual([])
  })
  test('Pokémon nuovo: ricerca completa solo per lui su ogni mappa e modalità, entra dove si classifica', async () => {
    const d2: GameData = { ...data, version: 'v2', mons: [...data.mons, { ...data.mons.find(m => m.key === 'eevee')!, key: 'nuovo' }] }
    const s = store(data)
    const f = fakeRun(j => (j.mon === 'nuovo' ? (j.map === 'prato' ? 1e6 : -1e6) : 0))
    const r = await updateRankings({ data: d2, ...s, finals: [...s.finals, 'nuovo'], run: f.run })
    expect(r.status).toBe('updated')
    expect(new Set(f.seen.map(x => x.job.mon))).toEqual(new Set(['nuovo']))
    expect(f.seen.map(x => `${x.job.map}:${x.job.objective}`).sort()).toEqual(['collina:damage', 'collina:speed', 'collina:survival', 'prato:damage', 'prato:speed', 'prato:survival'])
    expect(f.seen.every(x => !x.fast)).toBe(true)
    for (const o of OBJS) {
      expect(r.rankings.maps.prato!['0']![o][0]!.mon).toBe('nuovo')
      expect(r.rankings.maps.collina!['0']![o].at(-1)!.mon).toBe('nuovo')
    }
    expect(r.rankings.dataVersion).toBe('v2')
    expect(r.meta.mons).toContain('nuovo')
    expect(r.meta.fingerprints).toEqual(fingerprints(d2))
    // la classifica di partenza non cambia
    expect(s.rankings.maps.prato!['0']!.damage.some(e => e.mon === 'nuovo')).toBe(false)
  })
  test('strumento nuovo: si ricalcola solo dove lo scambio migliora il punteggio', async () => {
    const s = store(data)
    const useless = withItem(data, { key: 'moneta', name: 'x', desc: '', rarity: 1, mods: [{ stat: 'gold', mul: 1.5 }], max: 3 })
    const none = await updateRankings({ data: useless, ...s, run: fakeRun(() => 0).run, dryRun: true })
    expect(none.status).toBe('dry-run')
    expect(none.planned).toEqual([])
    const strong = withItem(data, { key: 'forza', name: 'x', desc: '', rarity: 1, mods: [{ stat: 'special', mul: 3 }, { stat: 'physical', mul: 3 }], max: 3 })
    const r = await updateRankings({ data: strong, ...s, run: fakeRun(() => 0).run, dryRun: true })
    expect(r.planned.length).toBeGreaterThan(0)
    // ogni voce pianificata migliora davvero con lo scambio
    for (const p of r.planned) {
      expect(p.why).toMatch(/^scambio con forza: \+/)
      const e = s.rankings.maps[p.job.map]!['0']![p.job.objective].find(x => x.mon === p.job.mon)!
      expect(swapGain(e.build!, p.job.objective, { items: ['forza'], relics: [], moves: [] }, strong).gain).toBeGreaterThan(SWAP_EPS)
    }
    // il KO migliora sempre con danno ×3
    expect(r.planned.filter(p => p.job.objective === 'damage')).toHaveLength(4)
  })
  test('riserva: si ricontrolla chi arriva entro il margine dal taglio, non chi è lontano', async () => {
    const strong = withItem(data, { key: 'forza', name: 'x', desc: '', rarity: 1, mods: [{ stat: 'special', mul: 3 }, { stat: 'physical', mul: 3 }], max: 3 })
    // 25 voci finte in cima (punteggio 100, senza build: le prime TOP non si toccano), taglio = 100
    const s0 = store(data, (_map, o) => ({ top: Array.from({ length: 25 }, (_, i) => ({ ...entry(`t${String(i).padStart(2, '0')}`, berry, o, data, 100), build: undefined })) }))
    const gain = swapGain({ ...band, map: 'prato' }, 'damage', { items: ['forza'], relics: [], moves: [] }, strong).gain
    expect(gain).toBeGreaterThan(SWAP_MARGIN)
    // «usa» e «senza» sono nella riserva: «usa» col punteggio salvato a 100 − guadagno (entro il margine), «senza» lontano
    for (const [map, byTier] of Object.entries(s0.meta.reserve)) {
      byTier['0']!.damage = [entry('usa', { ...band, map }, 'damage', data, 100 - gain), entry('senza', { ...berry, map }, 'damage', data, 100 - gain - 10)]
      byTier['0']!.speed = []; byTier['0']!.survival = []
    }
    const r = await updateRankings({ data: strong, ...s0, run: fakeRun(() => 0).run, dryRun: true, forcePartial: true })
    expect(r.planned.map(p => `${p.job.map}:${p.job.mon}`).sort()).toEqual(['collina:usa', 'prato:usa'])
  })
  test('strumento cambiato: si rifanno solo le voci che lo usano', async () => {
    const s = store(data)
    // la fascia non dà più nulla: chi non la usa non guadagna a prenderla
    const d2: GameData = { ...data, version: 'v2', items: data.items.map(i => (i.key === 'muscle-band' ? { ...i, mods: [{ stat: 'physical' as const, add: 0 }] } : i)) }
    const f = fakeRun(j => (j.mon === 'usa' ? -50 : 0))
    const r = await updateRankings({ data: d2, ...s, run: f.run })
    expect(r.status).toBe('updated')
    const full = f.seen.filter(x => !x.fast)
    expect(r.planned.every(p => p.job.mon === 'usa' && p.why === 'usa strumento muscle-band')).toBe(true)
    expect(r.planned).toHaveLength(6)
    expect(full.map(x => x.job.mon).every(m => m === 'usa')).toBe(true)
    // la voce ricalcolata scende sotto «senza»
    expect(r.rankings.maps.prato!['0']!.damage.map(e => e.mon)).toEqual(['senza', 'usa'])
  })
  test('blocco globale cambiato: serve il ricalcolo completo (con la stima), nessun calcolo; --force-partial procede', async () => {
    const s = store(data)
    const d2: GameData = { ...data, version: 'v2', bossStrikes: { ...data.bossStrikes!, bossDmg: 3 } }
    const f = fakeRun(() => 0)
    const r = await updateRankings({ data: d2, ...s, run: f.run, procs: 4 })
    expect(r.status).toBe('full-required')
    expect(r.estimateSec).toBeCloseTo(fullEstimate(2, 1, 2, 4), 9)
    expect(r.summary.join('\n')).toContain('blocco globale cambiato: bossStrikes')
    expect(f.seen).toEqual([])
    const p = await updateRankings({ data: d2, ...s, run: f.run, forcePartial: true })
    expect(p.status).toBe('updated')
    expect(p.rankings.stale).toEqual(['blocco globale cambiato: bossStrikes'])
  })
  test('voci senza build: per i cambi serve prima --backfill-builds', async () => {
    const s = store(data)
    for (const byTier of Object.values(s.rankings.maps)) for (const l of Object.values(byTier['0']!)) for (const e of l) delete e.build
    const d2 = withItem(data, { key: 'forza', name: 'x', desc: '', rarity: 1, mods: [], max: 1 })
    expect((await updateRankings({ data: d2, ...s, run: fakeRun(() => 0).run })).status).toBe('needs-backfill')
    // backfill: una ricerca per voce senza build (Sopravvivenza una volta per mappa), dal suo livello, senza ricerche in più
    const f = fakeRun(() => 1)
    const b = await backfillBuilds(data, s.rankings, s.finals, f.run, 'e1')
    expect(b.jobs).toBe(2 * 3 * 2)
    expect(f.seen.every(x => x.job.level === 40)).toBe(true)
    expect(Object.values(b.rankings.maps).every(t => Object.values(t['0']!).every(l => l.every(e => e.build)))).toBe(true)
    expect(b.meta.fingerprints).toEqual(fingerprints(data, 'e1'))
    await expect(backfillBuilds(d2, s.rankings, s.finals, f.run)).rejects.toThrow()
  })
})

describe('scambi e argomenti', () => {
  test('varianti: in più se c\'è posto, al posto di una o di tutte le copie, mai oltre il massimo', () => {
    const it = { key: 'forza', name: 'x', desc: '', rarity: 1 as const, mods: [], max: 2 }
    const d = { ...data, items: [...data.items, it] }
    const v = swapVariants({ ...berry, items: { 'oran-berry': 3 } }, 'items', 'forza', d).map(b => b.items)
    expect(v).toEqual([{ 'oran-berry': 3, forza: 1 }, { 'oran-berry': 2, forza: 1 }, { 'oran-berry': 1, forza: 2 }])
    expect(swapVariants({ ...berry, items: { forza: 2 } }, 'items', 'forza', d)).toEqual([])
    const r = data.relics[0]!.key
    expect(swapVariants({ ...berry, relics: ['a', 'b', 'c'] }, 'relics', r, data).map(b => b.relics)).toEqual([[r, 'b', 'c'], ['a', r, 'c'], ['a', 'b', r]])
    // mosse: solo fuori dalle Unioni e solo se il Pokémon la impara
    expect(swapVariants(band, 'moves', 'vine-whip', data).map(b => b.moves)).toEqual([['razor-leaf', 'solar-beam', 'vine-whip']])
    expect(swapVariants(band, 'moves', 'karate-chop', data)).toEqual([])
  })
  test('argomenti', () => {
    expect(parseUpdateArgs(['x.json', '4', '--dry-run', '--force-partial', '--k', '5', '--margin', '0.1'])).toEqual({ pos: ['x.json', '4'], dryRun: true, forcePartial: true, backfill: false, k: 5, margin: 0.1, rankings: 'data/rankings.json' })
    expect(parseUpdateArgs(['x', '--backfill-builds']).backfill).toBe(true)
    expect(() => parseUpdateArgs(['x', '--k', '0'])).toThrow()
  })
})
