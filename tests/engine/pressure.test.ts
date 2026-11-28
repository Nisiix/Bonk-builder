import { describe, test, expect } from 'vitest'
import { PRESSURE_SOURCE, DEATH_PENALTY, evaluate } from '../../src/engine/objectives'
import { CLASSIC_ZONES, DEFAULT_TIER, PRESSURE_STEP, SURVIVAL_OVERTIME, difficultyOf, pressureTable, simulatePressure } from '../../src/engine/pressure'
import { optimize } from '../../src/engine/optimizer'
import type { PressureInput, PressureTable } from '../../src/engine/pressure'
import type { Build, GameData } from '../../src/engine/types'
import { fixtureData as data } from '../fixtures/game-data.fixture'

const tab = pressureTable(data, 'prato') as PressureTable
const stats = { maxHp: 100, shieldMax: 0, evasion: 0, difficulty: 1, enemyAmount: 1, eliteSpawn: 1 }
const input = (o: Partial<Omit<PressureInput, 'stats'>> & { stats?: Partial<PressureInput['stats']> } = {}): PressureInput =>
  ({ clearDps: 0, taken: 1, heal: 0, ...o, stats: { ...stats, ...o.stats } })

/** Nemici apparsi in tutta la partita classica se nessuno muore mai e non c'è tetto. */
const totalIncome = (t: PressureTable) => t.steps.slice(0, t.classicSteps).reduce((s, x) => s + x.income * PRESSURE_STEP, 0)

// Build della fixture: un solo colpo (cannone di vetro che muore) e una fusione con calcio che completa.
const glass: Build = { monKey: 'bulbasaur', level: 40, map: 'prato', moves: ['razor-leaf'], unions: [], items: {}, relics: [], vitamins: {} }
const sturdy: Build = { ...glass, moves: ['razor-leaf', 'solar-beam'], unions: [['razor-leaf', 'solar-beam']], vitamins: { calcium: 10 } }

describe('tabella della pressione', () => {
  test('zone classiche di stageSeconds a passi, poi il fuori tempo in zona 3; in cache', () => {
    const d = data.director!
    expect(tab.classicSteps).toBe(CLASSIC_ZONES * d.stageSeconds / PRESSURE_STEP)
    expect(tab.steps.length).toBe(tab.classicSteps + SURVIVAL_OVERTIME / PRESSURE_STEP)
    expect(tab.steps.slice(tab.classicSteps).every(s => s.zone === CLASSIC_ZONES - 1)).toBe(true)
    expect(pressureTable(data, 'prato')).toBe(tab)
    // vita e danno dei nemici crescono da una zona all'altra e nel fuori tempo
    const first = tab.steps[0]!, z3 = tab.steps[tab.classicSteps - 1]!, last = tab.steps.at(-1)!
    expect(z3.hp).toBeGreaterThan(first.hp)
    expect(z3.dmg).toBeGreaterThan(first.dmg)
    expect(last.hp).toBeGreaterThan(z3.hp * d.swarmHp)
    expect(tab.steps.every(s => s.cap <= d.maxEnemies)).toBe(true)
  })
  test('senza direttore o con mappa sconosciuta: nessuna tabella', () => {
    expect(pressureTable({ ...data, director: undefined }, 'prato')).toBeNull()
    expect(pressureTable(data, 'nessuna')).toBeNull()
  })
})

describe('simulazione', () => {
  test('i KO non superano i nemici apparsi', () => {
    const r = simulatePressure(tab, input({ clearDps: 1e12, taken: 0 }))
    expect(r.completed).toBe(true)
    expect(r.kos).toBeCloseTo(totalIncome(tab), 6)
    // il doppio dei nemici (difficoltà × quantità) raddoppia i KO possibili
    const more = simulatePressure(tab, input({ clearDps: 1e12, taken: 0, stats: { enemyAmount: 2 } }))
    expect(more.kos).toBeCloseTo(2 * r.kos, 6)
  })
  test('senza danno i nemici si accumulano fino al tetto e non ci sono KO', () => {
    const r = simulatePressure(tab, input({ taken: 0 }))
    expect(r.kos).toBe(0)
    expect(r.completed).toBe(true)
  })
  test('il tempo di sopravvivenza cresce con i PS effettivi e con il recupero', () => {
    const base = input({ clearDps: 50 })
    const t0 = simulatePressure(tab, base, true).survivedSec
    expect(t0).toBeLessThan(tab.steps.length * PRESSURE_STEP)
    const tougher = simulatePressure(tab, { ...base, stats: { ...base.stats, maxHp: 300 } }, true).survivedSec
    const shield = simulatePressure(tab, { ...base, stats: { ...base.stats, shieldMax: 200 } }, true).survivedSec
    const armored = simulatePressure(tab, { ...base, taken: 0.5 }, true).survivedSec
    const healed = simulatePressure(tab, { ...base, heal: 5 }, true).survivedSec
    for (const t of [tougher, shield, armored, healed]) expect(t).toBeGreaterThan(t0)
    // l'elusione fa schivare (i-frame più brevi dopo una schivata, ma nessun danno)
    expect(simulatePressure(tab, { ...base, stats: { ...base.stats, evasion: 0.5 } }, true).survivedSec).toBeGreaterThan(t0)
  })
  test('un colpo non supera hitCap × PS massimi', () => {
    const huge = simulatePressure(tab, input({ clearDps: 50, taken: 1e9 }))
    const d = data.director!
    // a contatto: hitCap × PS per colpo, un colpo ogni hitIframes s → si muore in hitIframes / hitCap s di contatto
    expect(huge.survivedSec).toBeGreaterThanOrEqual(d.hitIframes / d.hitCap - 1e-9)
    expect(huge.completed).toBe(false)
  })
})

describe('obiettivi dalla simulazione', () => {
  test('KO: il cannone di vetro che muore prima perde contro la build che completa', () => {
    const g = evaluate(glass, data, 'damage'), s = evaluate(sturdy, data, 'damage')
    expect(g.completed).toBe(false)
    expect(s.completed).toBe(true)
    expect(g.kos!).toBeLessThan(s.kos!)
    expect(s.total - g.total).toBeGreaterThan(DEATH_PENALTY / 2)
    expect(s.unmodeled.some(u => u.source === PRESSURE_SOURCE)).toBe(true)
  })
  test('Speedrun: una corsa in cui si muore vale molto meno di una completata', () => {
    const g = evaluate(glass, data, 'speed'), s = evaluate(sturdy, data, 'speed')
    expect(g.completed).toBe(false)
    expect(s.total - g.total).toBeGreaterThan(DEATH_PENALTY / 2)
  })
  test('Sopravvivenza: più PS e armatura, più tempo e più punteggio', () => {
    const tank: Build = { ...glass, vitamins: { 'hp-up': 10, iron: 10 } }
    const g = evaluate(glass, data, 'survival'), t = evaluate(tank, data, 'survival')
    expect(t.survivedSec!).toBeGreaterThan(g.survivedSec!)
    expect(t.total).toBeGreaterThan(g.total)
  })
  test('KO: morire prima della fine pesa più di qualsiasi numero di KO', () => {
    // stessa build con più nemici (quantità × 40): più KO in partita ma si muore, e vale meno
    const crowd: GameData = { ...data, items: [...data.items, { key: 'flauto', name: 'Flauto', rarity: 1, desc: '', mods: [{ stat: 'enemyAmount', mul: 40 }], max: 1 }] }
    const safe = evaluate(sturdy, crowd, 'damage'), risky = evaluate({ ...sturdy, items: { flauto: 1 } }, crowd, 'damage')
    expect(safe.completed).toBe(true)
    expect(risky.completed).toBe(false)
    expect(risky.kos!).toBeGreaterThan(safe.kos!)
    expect(risky.total).toBeLessThan(safe.total)
  })
  test('senza mappa: nessuna simulazione, segnalata', () => {
    const e = evaluate({ ...sturdy, map: undefined }, data, 'damage')
    expect(e.kos).toBeUndefined()
    expect(e.unmodeled.some(u => u.source === PRESSURE_SOURCE)).toBe(true)
  })
})

describe('difficoltà', () => {
  test('la tabella applica i moltiplicatori del livello (vita, danno, quantità, tetto, élite, danno di fine zona)', () => {
    const d = data.director!, hard = data.difficulties![2]!
    const t2 = pressureTable(data, 'prato', 2)!
    expect(t2).not.toBe(tab)
    expect(pressureTable(data, 'prato', DEFAULT_TIER)).toBe(tab)
    const z1 = 0, z3 = tab.classicSteps - 1
    expect(t2.steps[z1]!.hp).toBeCloseTo(tab.steps[z1]!.hp * hard.enemyHp, 9)
    expect(t2.steps[z1]!.dmg).toBeCloseTo(tab.steps[z1]!.dmg * hard.enemyDmg, 9)
    expect(t2.steps[z1]!.income).toBeCloseTo(tab.steps[z1]!.income * hard.enemyAmount, 9)
    expect(t2.steps[z1]!.elite).toBeCloseTo(tab.steps[z1]!.elite + hard.elite, 9)
    // zona 3: danno di fine zona del livello (lateEnd[2]) al posto di quello normale (lateEnd[0])
    expect(t2.steps[z3]!.dmg).toBeCloseTo(tab.steps[z3]!.dmg * hard.enemyDmg * d.lateEnd[2]! / d.lateEnd[0]!, 9)
    expect(t2.steps.every((s, i) => s.cap >= tab.steps[i]!.cap)).toBe(true)
  })
  test('livello sconosciuto: nessuna tabella; senza tabella delle difficoltà solo il Normale', () => {
    expect(pressureTable(data, 'prato', 7)).toBeNull()
    expect(difficultyOf({ ...data, difficulties: undefined }, 0)?.enemyHp).toBe(1)
    expect(difficultyOf({ ...data, difficulties: undefined }, 1)).toBeNull()
    const e = evaluate({ ...sturdy, difficulty: 7 }, data, 'damage')
    expect(e.kos).toBeUndefined()
    expect(e.unmodeled).toContainEqual({ source: PRESSURE_SOURCE, reason: expect.stringContaining('livello di difficoltà 7') })
  })
  test('più difficile: con la stessa build meno KO e meno tempo di sopravvivenza', () => {
    for (const b of [glass, sturdy]) {
      const runs = [0, 1, 2].map(t => evaluate({ ...b, difficulty: t }, data, 'survival'))
      expect(runs[1]!.survivedSec!).toBeLessThan(runs[0]!.survivedSec!)
      expect(runs[2]!.survivedSec!).toBeLessThan(runs[1]!.survivedSec!)
      expect(runs[1]!.total).toBeLessThan(runs[0]!.total)
    }
    const ko = [0, 2].map(t => evaluate({ ...glass, difficulty: t }, data, 'damage'))
    expect(ko[1]!.kos!).toBeLessThan(ko[0]!.kos!)
  })
  test("la richiesta all'ottimizzatore porta la difficoltà nella build", () => {
    const req = { monKey: 'bulbasaur', objective: 'damage' as const, level: 40, fourthSlot: false, map: 'prato', beamWidth: 10 }
    expect(optimize(data, { ...req, difficulty: 2 }).build.difficulty).toBe(2)
    expect(optimize(data, req).build.difficulty).toBeUndefined()
  })
})
