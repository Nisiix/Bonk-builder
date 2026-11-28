import { describe, test, expect } from 'vitest'
import { PRESSURE_SOURCE, DEATH_PENALTY, evaluate } from '../../src/engine/objectives'
import {
  CLASSIC_ZONES, DEFAULT_TIER, PRESSURE_STEP, SWARM_SECONDS, bossFightSeconds, difficultyOf, endlessTable, overtimeMult,
  overtimeSteps, pressureTable, simulateEndless, simulateKos, simulateSpeedrun,
} from '../../src/engine/pressure'
import { optimize } from '../../src/engine/optimizer'
import type { PressureInput, PressureTable } from '../../src/engine/pressure'
import type { Build, GameData } from '../../src/engine/types'
import { fixtureData as data } from '../fixtures/game-data.fixture'

const tab = pressureTable(data, 'prato') as PressureTable
const stats = { maxHp: 100, shieldMax: 0, evasion: 0, difficulty: 1, enemyAmount: 1, eliteSpawn: 1 }
const input = (o: Partial<Omit<PressureInput, 'stats'>> & { stats?: Partial<PressureInput['stats']> } = {}): PressureInput =>
  ({ clearDps: 0, taken: 1, heal: 0, ...o, stats: { ...stats, ...o.stats } })

/** Nemici apparsi nelle 3 zone (fino a stageSeconds) se nessuno muore mai e non c'è tetto. */
const classicIncome = (t: PressureTable) => {
  let n = 0
  for (let z = 0; z < CLASSIC_ZONES; z++) for (let i = t.zoneStart[z]!; i < t.zoneEnd[z]!; i++) n += t.steps[i]!.rate * PRESSURE_STEP
  return n
}
const noOvertime: GameData = { ...data, overtime: undefined }

// Build della fixture: un solo colpo (cannone di vetro che muore) e una fusione con calcio che completa.
const glass: Build = { monKey: 'bulbasaur', level: 40, map: 'prato', moves: ['razor-leaf'], unions: [], items: {}, relics: [], vitamins: {} }
const sturdy: Build = { ...glass, moves: ['razor-leaf', 'solar-beam'], unions: [['razor-leaf', 'solar-beam']], vitamins: { calcium: 10 } }

describe('tabella della partita classica', () => {
  test('zone di stageSeconds a passi, ognuna seguita dallo sciame finale; in cache', () => {
    const d = data.director!
    const perZone = d.stageSeconds / PRESSURE_STEP, swarm = SWARM_SECONDS / PRESSURE_STEP
    expect(tab.zoneStart).toEqual([0, 1, 2].map(z => z * (perZone + swarm)))
    expect(tab.zoneEnd).toEqual(tab.zoneStart.map(s => s + perZone))
    expect(pressureTable(data, 'prato')).toBe(tab)
    // vita e danno crescono da una zona all'altra e nello sciame finale
    const first = tab.steps[0]!, z3 = tab.steps[tab.zoneEnd[2]! - 1]!, swarmLast = tab.steps.at(-1)!
    expect(z3.hp).toBeGreaterThan(first.hp)
    expect(z3.dmg).toBeGreaterThan(first.dmg)
    expect(swarmLast.hp).toBeGreaterThan(z3.hp * d.swarmHp)
    expect(tab.steps.every(s => s.cap <= d.maxEnemies)).toBe(true)
  })
  test('senza direttore o con mappa sconosciuta: nessuna tabella', () => {
    expect(pressureTable({ ...data, director: undefined }, 'prato')).toBeNull()
    expect(pressureTable(data, 'nessuna')).toBeNull()
  })
})

describe('KO della classifica', () => {
  test('nella partita classica i KO non superano i nemici apparsi e crescono con la quantità', () => {
    const t0 = pressureTable(noOvertime, 'prato')!
    const r = simulateKos(noOvertime, t0, input({ clearDps: 1e12, taken: 0 }))
    expect(r.completed).toBe(true)
    expect(r.kos).toBeCloseTo(classicIncome(t0), 6)
    const more = simulateKos(noOvertime, t0, input({ clearDps: 1e12, taken: 0, stats: { enemyAmount: 2 } }))
    expect(more.kos).toBeCloseTo(2 * r.kos, 6)
  })
  test('senza danno i nemici si accumulano fino al tetto e non ci sono KO', () => {
    const r = simulateKos(data, tab, input({ taken: 0 }))
    expect(r.kos).toBe(0)
  })
  test('i KO contano anche se si muore: morire prima dà meno KO, senza penalità', () => {
    const late = simulateKos(data, tab, input({ clearDps: 400, taken: 0.02 }))
    const early = simulateKos(data, tab, input({ clearDps: 400, taken: 1 }))
    expect(early.completed).toBe(false)
    expect(early.kos).toBeGreaterThan(0)
    expect(early.kos).toBeLessThan(late.kos)
    expect(early.survivedSec).toBeLessThan(late.survivedSec)
  })
  test('Prórroga: i KO del round valgono il moltiplicatore e si incassano se si esce vivi dal round', () => {
    const o = data.overtime!
    expect([0, 1, 2, 3, 4].map(r => overtimeMult(data, r))).toEqual([1.5, 2, 3, 4, 5])
    const strong = input({ clearDps: 1e15, taken: 0, meterDps: 1e15, bossDps: 1e15 })
    const all = simulateKos(data, tab, strong), classic = simulateKos(noOvertime, tab, strong)
    // immortale con capacità infinita: tutti i round, KO della Prórroga pesati (peso dei nemici) × moltiplicatore
    expect(all.kos).toBeGreaterThan(classic.kos)
    const leg = bossFightSeconds(data, tab.legendary!, 0, 1, 1e15, 1e15)
    const steps = overtimeSteps(data, tab, leg)!
    expect(steps.length).toBe(o.roundSecs * o.maxRounds / PRESSURE_STEP)
    const amount = 1 // quantità limitata tra 1 e amountMax
    let expected = 0
    steps.forEach((s, i) => { expected += (s.rate * amount * s.w + s.elites) * PRESSURE_STEP * overtimeMult(data, Math.floor(i * PRESSURE_STEP / o.roundSecs)) })
    // il tetto dei vivi non conta: si uccide tutto nello stesso passo
    expect(all.kos - classic.kos).toBeCloseTo(expected, 3)
    // la vita dei nemici cresce di round in round
    expect(steps.at(-1)!.hp).toBeGreaterThan(steps[0]!.hp * o.hpPerMin ** ((o.roundSecs * o.maxRounds - PRESSURE_STEP) / 60) * 0.99)
  })
  test('KO dalla valutazione: nessuna penalità per la morte, KO della Prórroga inclusi', () => {
    const g = evaluate(glass, data, 'damage'), s = evaluate(sturdy, data, 'damage')
    expect(g.completed).toBe(false)
    expect(s.kos!).toBeGreaterThan(g.kos!)
    expect(g.total).toBeCloseTo(Math.log(g.kos!), 9)
    expect(s.unmodeled.some(u => u.source === PRESSURE_SOURCE && u.reason.includes('Prórroga'))).toBe(true)
  })
  test('senza mappa: nessuna simulazione, segnalata', () => {
    const e = evaluate({ ...sturdy, map: undefined }, data, 'damage')
    expect(e.kos).toBeUndefined()
    expect(e.unmodeled.some(u => u.source === PRESSURE_SOURCE)).toBe(true)
  })
})

describe('Speedrun: durata delle lotte con i boss', () => {
  const f = data.bossFights!
  const fight = { hp: [1000], secs: 40, cap: 25 - f.capBank }
  test('fascia intermedia: la vita si adatta al DPS recente, la lotta dura secs × (1 + tierK × livello) × meter / DPS sui boss', () => {
    // base 3000: vita = 100 × 40 = 4000, tra la base e hpCap × base
    const mid = { ...fight, hp: [3000] }
    expect(bossFightSeconds(data, mid, 0, 1, 100, 100)).toBeCloseTo(40, 9)
    expect(bossFightSeconds(data, mid, 0, 1, 100, 200)).toBeCloseTo(23, 9) // 20 s, ma non sotto capSecs − riserva
    expect(bossFightSeconds(data, mid, 2, 1, 100, 100)).toBeCloseTo(40 * (1 + 2 * f.tierK), 9)
  })
  test('DPS basso: vita base / DPS sui boss; DPS alto: al più hpCap × base, poi il tetto dei guardiani', () => {
    expect(bossFightSeconds(data, fight, 0, 1, 10, 10)).toBeCloseTo(100, 9) // budget 400 < base: 1000 / 10
    expect(bossFightSeconds(data, fight, 0, 1, 1000, 100)).toBeCloseTo(f.hpCap * 1000 / 100, 9) // budget 40000 → 3000
    expect(bossFightSeconds(data, fight, 0, 1, 1e9, 1e9)).toBeCloseTo(25 - f.capBank, 9)
    // il leggendario del santuario non ha tetto
    expect(bossFightSeconds(data, { ...fight, cap: null }, 0, 1, 1e9, 1e9)).toBeCloseTo(f.hpCap * 1000 / 1e9, 12)
    expect(bossFightSeconds(data, fight, 0, 1, 100, 0)).toBe(Infinity)
  })
  test('la corsa è la somma delle lotte; più DPS sui boss, corsa più corta; si sopravvive alle ondate durante le lotte', () => {
    const fast = simulateSpeedrun(data, tab, input({ clearDps: 1e6, taken: 0, meterDps: 2000, bossDps: 2000 }))!
    const slow = simulateSpeedrun(data, tab, input({ clearDps: 1e6, taken: 0, meterDps: 2000, bossDps: 500 }))!
    expect(fast.completed).toBe(true)
    const sum = [...tab.guardians!, tab.legendary!].reduce((a, g) => a + bossFightSeconds(data, g, 0, 1, 2000, 2000), 0)
    expect(fast.runSec).toBeCloseTo(sum, 9)
    expect(slow.runSec!).toBeGreaterThan(fast.runSec!)
    const dies = simulateSpeedrun(data, tab, input({ clearDps: 0, taken: 1, meterDps: 1, bossDps: 1 }))!
    expect(dies.completed).toBe(false)
  })
  test('Speedrun dalla valutazione: −ln(tempo della corsa); morire vale molto meno di finire', () => {
    const g = evaluate(glass, data, 'speed'), s = evaluate(sturdy, data, 'speed')
    expect(g.completed).toBe(false)
    expect(s.completed).toBe(true)
    expect(s.total).toBeCloseTo(-Math.log(s.runSec!) + 0.01 * s.margin!, 9)
    expect(s.total - g.total).toBeGreaterThan(DEATH_PENALTY / 2)
  })
  test('senza guardiani nei dati: nessuna simulazione della corsa, segnalata', () => {
    const bare: GameData = { ...data, bossFights: undefined }
    const e = evaluate(sturdy, bare, 'speed')
    expect(e.runSec).toBeUndefined()
    expect(e.unmodeled).toContainEqual({ source: PRESSURE_SOURCE, reason: expect.stringContaining('lotte con i boss') })
  })
})

describe('Sopravvivenza: modalità senza fine', () => {
  const end = endlessTable(data, 'prato')!
  test('tabella fino a collapseEnd; vita e danno crescono, più in fretta dopo cataclisma e apocalisse', () => {
    const e = data.endless!
    expect(end.steps.length).toBe(e.collapseEnd / PRESSURE_STEP)
    expect(endlessTable(data, 'prato')).toBe(end)
    const at = (t: number) => end.steps[Math.floor(t / PRESSURE_STEP)]!
    expect(at(e.cataclysm + 60).hp / at(e.cataclysm - 60).hp).toBeGreaterThan(at(e.cataclysm - 60).hp / at(e.cataclysm - 180).hp)
    expect(at(e.apocalypse + 60).rate).toBeGreaterThan(at(e.apocalypse - 60).rate)
    expect(at(e.collapseEnd - 5).heal).toBeLessThan(0.01)
    expect(at(e.collapse - 5).heal).toBeGreaterThan(at(e.collapseEnd - 5).heal)
    expect(endlessTable({ ...data, endless: undefined }, 'prato')).toBeNull()
  })
  test('il tempo di sopravvivenza cresce con i PS effettivi e con il recupero', () => {
    const base = input({ clearDps: 50 })
    const t0 = simulateEndless(end, base).survivedSec
    expect(t0).toBeLessThan(end.horizon)
    const tougher = simulateEndless(end, { ...base, stats: { ...base.stats, maxHp: 300 } }).survivedSec
    const shield = simulateEndless(end, { ...base, stats: { ...base.stats, shieldMax: 200 } }).survivedSec
    const armored = simulateEndless(end, { ...base, taken: 0.5 }).survivedSec
    const healed = simulateEndless(end, { ...base, heal: 5 }).survivedSec
    for (const t of [tougher, shield, armored, healed]) expect(t).toBeGreaterThan(t0)
    expect(simulateEndless(end, { ...base, stats: { ...base.stats, evasion: 0.5 } }).survivedSec).toBeGreaterThan(t0)
  })
  test('un colpo non supera hitCap × PS massimi', () => {
    const huge = simulateEndless(end, input({ clearDps: 50, taken: 1e9 }))
    const d = data.director!
    expect(huge.survivedSec).toBeGreaterThanOrEqual(d.hitIframes / d.hitCap - 1e-9)
    expect(huge.completed).toBe(false)
  })
  test('il tempo di sopravvivenza non dipende dalla difficoltà della build (la modalità è sempre Normale)', () => {
    for (const b of [glass, sturdy]) {
      const runs = [0, 1, 2, 7].map(t => evaluate({ ...b, difficulty: t }, data, 'survival'))
      for (const r of runs) {
        expect(r.survivedSec).toBe(runs[0]!.survivedSec)
        expect(r.total).toBe(runs[0]!.total)
      }
    }
  })
  test('più PS e armatura, più tempo e più punteggio: ln(secondi)', () => {
    const tank: Build = { ...glass, vitamins: { 'hp-up': 10, iron: 10 } }
    const g = evaluate(glass, data, 'survival'), t = evaluate(tank, data, 'survival')
    expect(t.survivedSec!).toBeGreaterThan(g.survivedSec!)
    expect(t.total).toBeGreaterThan(g.total)
    expect(g.total).toBeCloseTo(Math.log(g.survivedSec!), 9)
  })
})

describe('difficoltà', () => {
  test('la tabella applica i moltiplicatori del livello (vita, danno, quantità, tetto, élite, danno di fine zona)', () => {
    const d = data.director!, hard = data.difficulties![2]!
    const t2 = pressureTable(data, 'prato', 2)!
    expect(t2).not.toBe(tab)
    expect(pressureTable(data, 'prato', DEFAULT_TIER)).toBe(tab)
    const z1 = 0, z3 = tab.zoneEnd[2]! - 1
    expect(t2.steps[z1]!.hp).toBeCloseTo(tab.steps[z1]!.hp * hard.enemyHp, 9)
    expect(t2.steps[z1]!.dmg).toBeCloseTo(tab.steps[z1]!.dmg * hard.enemyDmg, 9)
    expect(t2.steps[z1]!.rate).toBeCloseTo(tab.steps[z1]!.rate * hard.enemyAmount, 9)
    expect(t2.steps[z1]!.elite).toBeCloseTo(tab.steps[z1]!.elite + hard.elite, 9)
    // zona 3: danno di fine zona del livello (lateEnd[2]) al posto di quello normale (lateEnd[0])
    expect(t2.steps[z3]!.dmg).toBeCloseTo(tab.steps[z3]!.dmg * hard.enemyDmg * d.lateEnd[2]! / d.lateEnd[0]!, 9)
    expect(t2.steps.every((s, i) => s.cap >= tab.steps[i]!.cap)).toBe(true)
    // guardiani: vita base × vita del livello
    expect(t2.guardians![0]!.hp[0]).toBeCloseTo(tab.guardians![0]!.hp[0]! * hard.enemyHp, 9)
  })
  test('livello sconosciuto: nessuna tabella; senza tabella delle difficoltà solo il Normale', () => {
    expect(pressureTable(data, 'prato', 7)).toBeNull()
    expect(difficultyOf({ ...data, difficulties: undefined }, 0)?.enemyHp).toBe(1)
    expect(difficultyOf({ ...data, difficulties: undefined }, 1)).toBeNull()
    const e = evaluate({ ...sturdy, difficulty: 7 }, data, 'damage')
    expect(e.kos).toBeUndefined()
    expect(e.unmodeled).toContainEqual({ source: PRESSURE_SOURCE, reason: expect.stringContaining('livello di difficoltà 7') })
  })
  test('più difficile: con la stessa build lo Speedrun dura di più', () => {
    const runs = [0, 2].map(t => evaluate({ ...sturdy, difficulty: t }, data, 'speed'))
    expect(runs[1]!.runSec!).toBeGreaterThan(runs[0]!.runSec!)
    expect(runs[1]!.total).toBeLessThan(runs[0]!.total)
  })
  test("la richiesta all'ottimizzatore porta la difficoltà nella build", () => {
    const req = { monKey: 'bulbasaur', objective: 'damage' as const, level: 40, fourthSlot: false, map: 'prato', beamWidth: 10 }
    expect(optimize(data, { ...req, difficulty: 2 }).build.difficulty).toBe(2)
    expect(optimize(data, req).build.difficulty).toBeUndefined()
  })
})
