import { describe, test, expect } from 'vitest'
import { KO_LOW_SHARE, chestCost, foldZones, levelFromXp } from '../../src/engine/economy'
import type { ZonePart } from '../../src/engine/economy'
import { DEATH_PENALTY, evaluate } from '../../src/engine/objectives'
import { growthRun, speedPlan, withSpeedPlan } from '../../src/engine/speedplan'
import { MAX_ITEM_COPIES, MOVE_SLOTS_WITH_LAB, buildPicks, levelUps, optimize, phaseOpts } from '../../src/engine/optimizer'
import { PHASE_HELP, formAt, planPhases } from '../../src/engine/phases'
import type { BuildPhase } from '../../src/engine/phases'
import type { Build, GameData, Mon } from '../../src/engine/types'
import { farmFixture, fixtureData } from '../fixtures/game-data.fixture'

// Linea evolutiva sintetica (nomi inventati): forma base → intermedia al Nv. 18 → finale al Nv. 34.
const base = fixtureData.mons.find(m => m.key === 'bulbasaur')!
const line: Mon[] = [
  { ...base, key: 'semino', name: 'Semino', evoStage: 0 },
  { ...base, key: 'germoglio', name: 'Germoglio', evoStage: 1, evoFrom: 'semino', evoLevels: [18] },
  { ...base, key: 'alberone', name: 'Alberone', evoStage: 2, evoFrom: 'germoglio', evoLevels: [18, 34] },
]
const data: GameData = { ...fixtureData, mons: [...fixtureData.mons, ...line] }
const map = fixtureData.maps![0]!.key
const farmData = farmFixture(data)

const subset = (a: Record<string, number>, b: Record<string, number>) => Object.entries(a).every(([k, n]) => (b[k] ?? 0) >= n)
const asBuild = (p: BuildPhase, ref: Build): Build => ({
  ...ref, monKey: p.monKey, level: p.level, moves: p.moves.map(m => m.key), unions: p.unions, items: p.items, relics: p.relics, vitamins: p.vitamins,
  fusionStars: p.fusionStars, moveLevels: Object.fromEntries(p.moves.filter(m => m.level < 8).map(m => [m.key, m.level])),
})

describe('evoluzioni nella partita', () => {
  test('forma al livello: si risale finché l\'evoluzione non è arrivata', () => {
    const top = line[2]!
    expect(formAt(data, top, 5).key).toBe('semino')
    expect(formAt(data, top, 18).key).toBe('germoglio')
    expect(formAt(data, top, 33).key).toBe('germoglio')
    expect(formAt(data, top, 34).key).toBe('alberone')
    expect(formAt(data, base, 1).key).toBe('bulbasaur')
  })
  test('dati estratti: livelli del roster (Totodile 26 e 40, Chikorita 24 e 41)', async () => {
    const { readFileSync } = await import('node:fs')
    const real = JSON.parse(readFileSync(new URL('../../data/game-data.json', import.meta.url), 'utf8')) as GameData
    const get = (k: string) => real.mons.find(m => m.key === k)!
    expect(get('feraligatr').evoLevels).toEqual([26, 40])
    expect(get('feraligatr').evoFrom).toBe('croconaw')
    expect(get('meganium').evoLevels).toEqual([24, 41])
    expect(get('mewtwo').evoLevels).toBeUndefined()
  })
})

describe('economia zona per zona', () => {
  const part = (zone: number, gold: number, xp = 100): ZonePart => ({ zone, secs: 600, kills: gold / 0.2, gold, xp, luck: 0, nuggets: 0, clover: 1, dowsing: 0 })
  test('le Poké Ball di una zona si comprano solo lì (14) e il prezzo sale con tutte quelle comprate', () => {
    const z = foldZones([part(0, 1e12), part(1, 0)])
    expect(z[0]!.bought).toBe(14)
    expect(z[1]!.bought).toBeGreaterThan(14)
    expect(z[1]!.bought).toBeLessThanOrEqual(28)
    expect(z[1]!.free).toBe(8)
    expect(z[1]!.endSec).toBe(1200)
  })
  test('intervallo dei livelli: il basso con KO_LOW_SHARE dell\'esperienza', () => {
    const z = foldZones([part(0, 10, 4000), part(1, 10, 6000)])
    expect(z[1]!.level).toBe(levelFromXp(10000))
    expect(z[1]!.levelLow).toBe(levelFromXp(10000 * KO_LOW_SHARE))
    expect(z[1]!.levelLow!).toBeLessThan(z[1]!.level)
  })
  test('l\'oro avanza da una zona all\'altra', () => {
    const z = foldZones([part(0, chestCost(0, 0, 0) - 1), part(1, 1)])
    expect(z[0]!.bought).toBe(0)
    expect(z[1]!.bought).toBe(1)
  })
})

describe('fasi della build', () => {
  const req = { monKey: 'bulbasaur', level: 40, fourthSlot: true, labMax: true, map } as const
  test('KO: livelli delle fasi dalla partita con la build che cresce (basso dell\'intervallo)', () => {
    const q = { ...req, objective: 'damage' as const }
    const r = optimize(farmData, q)
    const g = growthRun(farmData, r.build, MOVE_SLOTS_WITH_LAB, MAX_ITEM_COPIES, farmData.director!.stageSeconds)
    expect(g).not.toBeNull()
    expect(g!.legs.map(l => l.level)).toEqual([...g!.legs.map(l => l.level)].sort((a, b) => a - b))
    const ph = planPhases(farmData, r.build, 'damage', MOVE_SLOTS_WITH_LAB, MAX_ITEM_COPIES, phaseOpts(farmData, q, MOVE_SLOTS_WITH_LAB))
    const low = (xp: number) => Math.min(r.build.level, levelFromXp(xp * KO_LOW_SHARE))
    expect(ph.phases[0]!.level).toBeLessThanOrEqual(low(g!.legs[0]!.xp!))
    expect(ph.reached).toBe(levelFromXp(g!.xp! * KO_LOW_SHARE))
    // la build di fine fase giocata da subito darebbe un livello almeno uguale
    const old = planPhases(farmData, r.build, 'damage', MOVE_SLOTS_WITH_LAB, MAX_ITEM_COPIES)
    expect(old.phases[0]!.level).toBeGreaterThanOrEqual(ph.phases[0]!.level)
  }, 120000)
  for (const objective of ['damage', 'speed', 'survival'] as const) {
    test(`${objective}: Inizio ⊆ Metà ⊆ build finale, nei budget delle zone`, () => {
      // Speedrun col farm: con le ondate della fixture di base nessuna corsa arriva alla vittoria (vedi farmFixture)
      const r = optimize(objective === 'speed' ? farmData : data, { ...req, objective })
      expect(r.phases.map(p => p.key)).toEqual(['inizio', 'meta', 'fine'])
      const [a, b, c] = r.phases as [BuildPhase, BuildPhase, BuildPhase]
      // la fine è la build finale
      expect(c.level).toBe(r.build.level)
      expect(c.items).toEqual(r.build.items)
      expect(c.relics).toEqual(r.build.relics)
      for (const [x, y] of [[a, b], [b, c]] as const) {
        // la mossa della sola fase (Hypno) si dimentica nella zona dopo
        for (const m of x.moves) if (m.key !== x.hypno) expect(y.moves.find(n => n.key === m.key)!.level).toBeGreaterThanOrEqual(m.level)
        expect(subset(Object.fromEntries(Object.entries(x.items).filter(([k]) => !x.economy.includes(k))), y.items)).toBe(true)
        expect(x.relics.every(k => y.relics.includes(k))).toBe(true)
        expect(subset(x.vitamins, y.vitamins)).toBe(true)
        expect(x.unions.every(u => y.unions.some(v => v.join('+') === u.join('+')))).toBe(true)
        expect(y.level).toBeGreaterThanOrEqual(x.level)
      }
      ;[a, b].forEach((p, i) => {
        const pb = asBuild(p, r.build)
        expect(buildPicks(pb)).toBeLessThanOrEqual(levelUps(p.level))
        expect(Object.values(p.items).reduce((s, n) => s + n, 0)).toBeLessThanOrEqual(Math.min(MAX_ITEM_COPIES, p.balls))
        expect(p.relics.length).toBeLessThanOrEqual(i + 1)
        expect(p.unions.length).toBeLessThanOrEqual(i + 1)
        expect(p.moves.length - p.unions.length).toBeLessThanOrEqual(MOVE_SLOTS_WITH_LAB)
        expect(p.untilSec).toBeGreaterThan(0)
        // gli strumenti di economia non sono nella build finale
        for (const k of p.economy) expect(r.build.items[k]).toBeUndefined()
      })
      expect(b.untilSec).toBeGreaterThan(a.untilSec)
    }, 30000)
  }
  test('la forma della fase segue i livelli di evoluzione; la fine è il Pokémon scelto', () => {
    const final: Build = { monKey: 'alberone', level: 40, map, labMax: true, moves: ['razor-leaf', 'tackle'], unions: [], items: { 'muscle-band': 2 }, relics: [], vitamins: { protein: 4 } }
    const { phases } = planPhases(data, final, 'damage', MOVE_SLOTS_WITH_LAB, MAX_ITEM_COPIES)
    for (const p of phases) expect(p.monKey).toBe(p.key === 'fine' ? 'alberone' : formAt(data, line[2]!, p.level).key)
    const all = phases.flatMap(p => p.notes).join(' ')
    if (phases[0]!.level < 18) expect(phases[0]!.monKey).toBe('semino')
    if (phases.some(p => p.level >= 18)) expect(all).toContain('Evolve in Germoglio al Nv. 18')
  })
  test('senza mappa nessuna fase', () => {
    const r = optimize(data, { monKey: 'bulbasaur', objective: 'damage', level: 40, fourthSlot: false, beamWidth: 10 })
    expect(r.phases).toEqual([])
    expect(PHASE_HELP.join(' ')).toContain('zona 3')
  })
})

describe('livello della build dalla partita (KO)', () => {
  test('punto fisso: la build usa il livello che le sue fasi raggiungono', () => {
    const r = optimize(data, { monKey: 'bulbasaur', objective: 'damage', level: 40, fourthSlot: true, labMax: true, map, levelFromRun: true })
    expect(r.levelBasis.fromRun).toBe(true)
    expect(r.levelBasis.reached).not.toBeNull()
    expect(r.build.level).toBe(r.levelBasis.used)
    expect(r.levelBasis.reached!).toBeGreaterThanOrEqual(r.build.level)
    // Speedrun: il livello è quello che il piano col farm dà all'ingresso del santuario
    const s = optimize(farmData, { monKey: 'bulbasaur', objective: 'speed', level: 40, fourthSlot: true, labMax: true, map, levelFromRun: true })
    expect(s.levelBasis.fromRun).toBe(true)
    expect(s.build.level).toBe(s.levelBasis.reached)
    expect(s.score.speed?.level).toBe(s.build.level)
  }, 60000)
  test('Speedrun: se il profilo rapido trova una corsa vinta, la ricerca completa ne trova almeno una', () => {
    for (const d of [farmData, data]) {
      for (const monKey of ['bulbasaur', 'squirtle']) {
        const q = { monKey, objective: 'speed' as const, level: 40, fourthSlot: true, labMax: true, map, levelFromRun: true }
        const fast = optimize(d, { ...q, profile: 'fast' }), full = optimize(d, q)
        if (fast.score.completed) expect(full.score.completed, `${monKey}`).toBe(true)
      }
    }
  }, 60000)
})

describe('regressione della ricerca', () => {
  test('il risultato non è peggiore di build fatte a mano (fixture)', () => {
    // build ragionevoli scritte a mano per la fixture: l'ottimizzatore deve trovare almeno altrettanto
    const hand: Build[] = [
      { monKey: 'bulbasaur', level: 40, map, labMax: true, moves: ['razor-leaf', 'solar-beam'], unions: [['razor-leaf', 'solar-beam']], fusionStars: { 'razor-leaf+solar-beam': 5 }, items: { 'choice-specs': 1, 'wide-lens': 2, 'scope-lens': 3 }, relics: ['moon-shard', 'ancient-amber'], vitamins: { calcium: 10, 'hp-up': 10 } },
      { monKey: 'bulbasaur', level: 40, map, labMax: true, moves: ['razor-leaf', 'sludge-bomb', 'vine-whip'], unions: [], items: { 'muscle-band': 3, leftovers: 2, 'expert-belt': 1 }, relics: ['ancient-amber'], vitamins: { protein: 10, 'hp-up': 6 } },
    ]
    for (const h of hand) expect(buildPicks(h)).toBeLessThanOrEqual(levelUps(40))
    for (const objective of ['damage', 'speed', 'survival'] as const) {
      const r = optimize(data, { monKey: 'bulbasaur', objective, level: 40, fourthSlot: true, labMax: true, map })
      // Speedrun: la build a mano col suo piano (tutta la build al Nv. 40 all'ingresso del santuario), come l'ottimizzatore
      const handScore = (h: Build) => {
        const e = evaluate(h, data, objective)
        if (objective !== 'speed') return e.total
        const p = speedPlan(data, h, MOVE_SLOTS_WITH_LAB, MAX_ITEM_COPIES, true)
        return p ? withSpeedPlan(e, p).total : e.total - DEATH_PENALTY
      }
      for (const h of hand) expect(r.score.total, `${objective} ${h.moves.join(',')}`).toBeGreaterThanOrEqual(handScore(h) - 1e-9)
    }
  }, 60000)
})
