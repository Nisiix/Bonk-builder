import { describe, test, expect } from 'vitest'
import { PRESSURE_SOURCE, DEATH_PENALTY, evaluate, runScore } from '../../src/engine/objectives'
import {
  BOSS_DAMAGE_UNMODELED, BOSS_HITS_TO_SURVIVE, BOSS_HITS_UNMODELED, CLASSIC_ZONES, DEFAULT_TIER, PRESSURE_STEP,
  SWARM_SECONDS, bossBiggestHit, bossFightSeconds, difficultyOf, endlessTable, overtimeMult, overtimeSteps,
  pressureTable, simulateEndless, simulateKos, simulateSpeedrun,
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
  test('nella simulazione i KO contano anche se si muore: morire prima dà meno KO (la penalità è nel punteggio)', () => {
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
  test('KO dalla valutazione: morire nella partita classica costa DEATH_PENALTY; KO della Prórroga inclusi', () => {
    // colpi dei boss enormi (tetto 0.4, numeri inventati): nessuna build regge il primo guardiano
    const brutal: GameData = { ...data, bossStrikes: { ...data.bossStrikes!, bossDmg: 1e6, hits: [[1, 0.1, 0.4]] } }
    const g = evaluate(sturdy, brutal, 'damage'), s = evaluate(sturdy, data, 'damage')
    expect(g.completed).toBe(false)
    expect(s.completed).toBe(true)
    expect(s.kos!).toBeGreaterThan(g.kos!)
    const classic = CLASSIC_ZONES * data.director!.stageSeconds
    expect(g.total).toBeCloseTo(Math.log(Math.max(1, g.kos!)) - DEATH_PENALTY + Math.log(Math.max(1e-6, g.survivedSec! / classic)), 9)
    expect(s.total).toBeCloseTo(Math.log(s.kos!) + 0.01 * s.margin!, 9)
    expect(s.total - g.total).toBeGreaterThan(DEATH_PENALTY)
    expect(s.unmodeled.some(u => u.source === PRESSURE_SOURCE && u.reason.includes('Prórroga'))).toBe(true)
  })
  test('KO: chi muore con più KO perde contro chi sopravvive con meno', () => {
    const classic = CLASSIC_ZONES * data.director!.stageSeconds
    // muore a un secondo dalla fine della partita classica con 100 volte i KO di chi la completa
    const dies = { kos: 1e6, completed: false, survivedSec: classic - 1, margin: 1 }
    const few = { kos: 1e4, completed: true, survivedSec: classic, margin: 0 }
    expect(runScore(few, 'damage', classic)).toBeGreaterThan(runScore(dies, 'damage', classic))
    // tra due morti vale ancora di più chi fa più KO e chi resiste di più
    expect(runScore(dies, 'damage', classic)).toBeGreaterThan(runScore({ ...dies, kos: 1e5 }, 'damage', classic))
    expect(runScore(dies, 'damage', classic)).toBeGreaterThan(runScore({ ...dies, survivedSec: classic / 2 }, 'damage', classic))
    // morire nella Prórroga dopo la vittoria non è morire: simulateKos la dà per completata
    const strong = input({ clearDps: 1e15, taken: 0, meterDps: 1e15, bossDps: 1e15 })
    expect(simulateKos(data, tab, strong).completed).toBe(true)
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
    // budget 400 < base: 1000 / 10 = 100 s a danno costante, ma oltre exhaustAfter × secs = 80 s arriva la stanchezza
    const ln = Math.log(f.exhaustBase), t0 = f.exhaustAfter * 40
    expect(bossFightSeconds(data, fight, 0, 1, 10, 10)).toBeCloseTo(t0 + f.exhaustSecs / ln * Math.log(1 + (100 - t0) * ln / f.exhaustSecs), 9)
    expect(bossFightSeconds(data, fight, 0, 1, 1000, 100)).toBeCloseTo(f.hpCap * 1000 / 100, 9) // budget 40000 → 3000
    expect(bossFightSeconds(data, fight, 0, 1, 1e9, 1e9)).toBeCloseTo(25 - f.capBank, 9)
    // il leggendario del santuario non ha tetto
    expect(bossFightSeconds(data, { ...fight, cap: null }, 0, 1, 1e9, 1e9)).toBeCloseTo(f.hpCap * 1000 / 1e9, 12)
    expect(bossFightSeconds(data, fight, 0, 1, 100, 0)).toBe(Infinity)
  })
  test('stanchezza: oltre exhaustAfter × secs il danno al boss cresce di exhaustBase ogni exhaustSecs s', () => {
    // vita base 1000, DPS 5: 200 s a danno costante; con la stanchezza il danno fatto in t s è l'integrale del moltiplicatore
    const t = bossFightSeconds(data, fight, 0, 1, 5, 5), t0 = f.exhaustAfter * fight.secs, ln = Math.log(f.exhaustBase)
    expect(t).toBeGreaterThan(t0)
    expect(t).toBeLessThan(200)
    const done = 5 * t0 + 5 * f.exhaustSecs / ln * (f.exhaustBase ** ((t - t0) / f.exhaustSecs) - 1)
    expect(done).toBeCloseTo(1000, 6)
    // sotto la soglia nulla cambia
    expect(bossFightSeconds(data, fight, 0, 1, 20, 20)).toBeCloseTo(50, 9)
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

describe('lotte con i boss: reggere i colpi più forti', () => {
  const k = data.bossStrikes!
  const same = (raw: number) => raw
  const g1 = tab.guardians![1]! // due candidati (squirtle, eevee): conta il peggiore
  // danno del direttore della zona 2 a t = 0 (tempo virtuale 0): solo il fattore della zona × late × danno del livello
  const d0 = data.director!
  const zoneDmg1 = d0.dmgZone[1]! * d0.late[0]! * difficultyOf(data, 0)!.enemyDmg
  const rawMax = Math.max(...g1.dmg!) * zoneDmg1 * k.bossDmg * Math.max(...k.hits.map(h => h[0]!))
  // colpi più duri (tetto 0.4: tre colpi al tetto superano i PS massimi), numeri inventati come la fixture
  const harsh: GameData = { ...data, bossStrikes: { ...k, hits: [[1.6, 0.12, 0.4], [1, 0.05, 0.2]] } }
  const hTab = pressureTable(harsh, 'prato')!

  test('il numero di colpi da reggere è una scelta del motore: 3', () => {
    expect(BOSS_HITS_TO_SURVIVE).toBe(3)
  })
  test('colpo più forte: danno × moltiplicatore sul candidato peggiore, tra il minimo e il tetto dei PS', () => {
    // PS intermedi: il minimo (0.12 × PS = 0.6 × danno) e il tetto (0.3 × PS = 1.5 × danno) non contano
    const mid = rawMax / 0.2
    expect(bossBiggestHit(data, tab, g1, 0, input({ mitigate: same, stats: { maxHp: mid } }))).toBeCloseTo(rawMax, 9)
    // PS minimi: il tetto più alto dei colpi
    expect(bossBiggestHit(data, tab, g1, 0, input({ mitigate: same, stats: { maxHp: 1 } }))).toBeCloseTo(0.3, 9)
    // PS enormi: il minimo più alto (0.12 × PS), × il moltiplicatore del livello sotto bigFloor
    const huge = 1e9
    expect(bossBiggestHit(data, tab, g1, 0, input({ mitigate: same, stats: { maxHp: huge } }))).toBeCloseTo(0.12 * huge, 3)
    const t2 = pressureTable(data, 'prato', 2)!
    expect(bossBiggestHit(data, t2, t2.guardians![1]!, 0, input({ mitigate: same, stats: { maxHp: huge } }))).toBeCloseTo(0.12 * k.strikeTier[2]! * huge, 3)
    // la mitigazione riduce anche il minimo, di floorMitigation × la parte mitigata
    expect(bossBiggestHit(data, tab, g1, 0, input({ mitigate: r => r / 2, stats: { maxHp: huge } }))).toBeCloseTo(0.12 * (1 - k.floorMitigation / 2) * huge, 3)
    // più tardi nella zona il danno del direttore cresce
    const late = bossBiggestHit(data, tab, g1, data.director!.stageSeconds, input({ mitigate: same, stats: { maxHp: mid } }))!
    expect(late).toBeGreaterThan(rawMax)
  })
  test('i tipi del boss passano alla mitigazione (tipo principale di ogni candidato)', () => {
    const seen: (string | undefined)[] = []
    bossBiggestHit(data, tab, g1, 0, input({ mitigate: (r, t) => { seen.push(t); return r }, stats: { maxHp: 100 } }))
    expect(new Set(seen)).toEqual(new Set(['water', 'normal']))
  })
  test('senza colpi nei dati o senza mitigazione: nessun controllo', () => {
    expect(bossBiggestHit({ ...data, bossStrikes: undefined }, tab, g1, 0, input({ mitigate: same }))).toBeNull()
    expect(bossBiggestHit(data, tab, g1, 0, input())).toBeNull()
  })
  const strong = (o: Partial<PressureInput['stats']> = {}, mitigate: PressureInput['mitigate'] = same) =>
    input({ clearDps: 1e6, taken: 0, meterDps: 2000, bossDps: 2000, mitigate, stats: { maxHp: 1, ...o } })
  test('Speedrun: chi non regge tre colpi muore al primo guardiano; scudo o mitigazione lo salvano', () => {
    const fails = simulateSpeedrun(harsh, hTab, strong())!
    expect(fails.completed).toBe(false)
    expect(fails.margin).toBe(0)
    expect(fails.survivedSec).toBe(0)
    // tre colpi al tetto: 1.2 × PS < PS + scudo 0.3 × PS
    expect(simulateSpeedrun(harsh, hTab, strong({ shieldMax: 0.3 }))!.completed).toBe(true)
    // PS intermedi e danno quasi tutto mitigato: il colpo è il minimo ridotto, molto sotto un terzo dei PS
    expect(simulateSpeedrun(harsh, hTab, strong({ maxHp: rawMax / 0.2 }, r => r / 10))!.completed).toBe(true)
    // senza controllo (nessuna mitigazione passata) la stessa build finisce
    expect(simulateSpeedrun(harsh, hTab, { ...strong(), mitigate: undefined })!.completed).toBe(true)
  })
  test('KO: chi non regge il primo guardiano nemmeno andandoci subito resta a fare KO e muore in zona 1; scudo lo salva', () => {
    const fails = simulateKos(harsh, hTab, strong())
    const ok = simulateKos(harsh, hTab, strong({ shieldMax: 0.3 }))
    expect(fails.completed).toBe(false)
    expect(fails.survivedSec).toBeLessThanOrEqual(data.director!.stageSeconds)
    expect(fails.kos).toBeGreaterThan(0)
    expect(ok.completed).toBe(true)
    expect(ok.kos).toBeGreaterThan(0)
  })
  test('KO: il guardiano si sveglia quando vuoi, quindi si va da lui prima che le ondate tolgano i PS per reggerlo', () => {
    const base = input({ clearDps: 400, taken: 0.01, meterDps: 2000, bossDps: 2000, stats: { maxHp: 100, shieldMax: 30 } })
    // senza controllo dei colpi si resta tutta la zona e le ondate uccidono; col controllo si parte prima e si completa
    const stays = simulateKos(harsh, hTab, base), leaves = simulateKos(harsh, hTab, { ...base, mitigate: same })
    expect(stays.completed).toBe(false)
    expect(leaves.completed).toBe(true)
    // i PS servono per i colpi: a fine partita classica restano almeno quelli per tre colpi del guardiano 3
    expect(leaves.margin).toBeGreaterThan(0)
  })
  test('dalla valutazione: colpi nei dati → controllo segnalato con quel che resta fuori; senza → danno dei boss non valutato', () => {
    const brutal: GameData = { ...data, bossStrikes: { ...k, bossDmg: 1e6, hits: [[1, 0.1, 0.4]] } }
    const s = evaluate(sturdy, data, 'speed'), b = evaluate(sturdy, brutal, 'speed')
    expect(s.completed).toBe(true)
    expect(b.completed).toBe(false)
    expect(s.total - b.total).toBeGreaterThan(DEATH_PENALTY / 2)
    expect(s.unmodeled.some(u => u.reason === BOSS_HITS_UNMODELED)).toBe(true)
    const bare = evaluate(sturdy, { ...data, bossStrikes: undefined }, 'damage')
    expect(bare.unmodeled.some(u => u.reason === BOSS_DAMAGE_UNMODELED)).toBe(true)
    expect(bare.unmodeled.some(u => u.reason === BOSS_HITS_UNMODELED)).toBe(false)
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
  test("KO: l'ottimizzatore trova una build che completa la partita classica", () => {
    const r = optimize(data, { monKey: 'bulbasaur', objective: 'damage', level: 40, fourthSlot: false, map: 'prato', beamWidth: 10 })
    expect(r.score.completed).toBe(true)
  })
  test("la richiesta all'ottimizzatore porta la difficoltà nella build", () => {
    const req = { monKey: 'bulbasaur', objective: 'damage' as const, level: 40, fourthSlot: false, map: 'prato', beamWidth: 10 }
    expect(optimize(data, { ...req, difficulty: 2 }).build.difficulty).toBe(2)
    expect(optimize(data, req).build.difficulty).toBeUndefined()
  })
})
