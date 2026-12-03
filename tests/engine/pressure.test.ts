import { describe, test, expect } from 'vitest'
import { PRESSURE_SOURCE, DEATH_PENALTY, evaluate, runScore } from '../../src/engine/objectives'
import {
  BOSS_DAMAGE_UNMODELED, BOSS_HITS_UNMODELED, BOSS_STRIKE_EVERY, BOSS_STRIKE_HIT, CLASSIC_ZONES, DEFAULT_TIER, PRESSURE_STEP,
  SWARM_SECONDS, bossBiggestHit, bossFightSeconds, difficultyOf, endlessTable, fightGuardian, guardianSeconds, legendarySeconds, meterAt, overtimeMult, overtimeSteps,
  pressureTable, runDead, runStart, simulateEndless, simulateKos, simulateSpeedrun,
} from '../../src/engine/pressure'
import type { Rescue, RtSim } from '../../src/engine/runtime'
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
    const x = input({ clearDps: 1e6, taken: 0, meterDps: 2000, bossDps: 2000 })
    const sum = tab.guardians!.reduce((a, g) => a + guardianSeconds(data, tab, g, 0, x), 0) + legendarySeconds(data, tab, x)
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

describe('lotte con i boss nel tempo', () => {
  const k = data.bossStrikes!
  const same = (raw: number) => raw
  const g1 = tab.guardians![1]! // due candidati (squirtle, eevee): conta il peggiore
  // danno del direttore della zona 2 a t = 0 (tempo virtuale 0): solo il fattore della zona × late × danno del livello
  const d0 = data.director!
  const zoneDmg1 = d0.dmgZone[1]! * d0.late[0]! * difficultyOf(data, 0)!.enemyDmg
  const rawMax = Math.max(...g1.dmg!) * zoneDmg1 * k.bossDmg * Math.max(...k.hits.map(h => h[0]!))
  // colpi più duri (tetto 0.4), numeri inventati come la fixture
  const harsh: GameData = { ...data, bossStrikes: { ...k, hits: [[1.6, 0.12, 0.4], [1, 0.05, 0.2]] } }
  const hTab = pressureTable(harsh, 'prato')!
  // PS intermedi: il colpo più forte di g1 a t = 0 è 0,2 × PS coi colpi duri (né minimo né tetto), 0,04 × PS con la fixture
  const mid = rawMax / 0.2, midData = rawMax / 0.04
  const gH = hTab.guardians![1]!
  const at = (o: Partial<PressureInput['stats']> = {}, x: Partial<Omit<PressureInput, 'stats'>> = {}) =>
    input({ mitigate: same, ...x, stats: { maxHp: mid, ...o } })
  /** Effetti a runtime vuoti con i salvataggi dati (numeri inventati). */
  const rtWith = (rescues: Rescue[]): RtSim => ({
    perKill: 0, perKillElite: 0, perKillHeal: 0, perDodge: 0, dodgeCap: 0, thorns: 0, blocks: [], halves: [], contactCut: 0, ccCut: 0,
    eliteMul: 1, healTaken: 0, shieldHps: 0, rescues, lowHp: [],
    dyn: { metronome: 0, claw: null, cell: 0, reaper: 0, amber: null, adrenaline: 0, abyss: null, fast: 0, lure: 0, rage: false },
  })
  /** PS (frazione dei massimi) dopo una lotta di `secs` s con g1 svegliato a t = 0. */
  const after = (d: GameData, x: PressureInput, secs: number) => {
    const r = runStart(x)
    const won = fightGuardian(d, hTab, gH, 0, x, r, secs)
    return { won, hp: r.hp / x.stats.maxHp, dead: runDead(r) }
  }

  test('cadenza e frazione dei colpi: scelte del motore (2,8 s, la mossa più rapida; metà dei colpi)', () => {
    expect(BOSS_STRIKE_EVERY).toBe(2.8)
    expect(BOSS_STRIKE_HIT).toBe(0.5)
  })
  test('colpo più forte: danno × moltiplicatore sul candidato peggiore, tra il minimo e il tetto dei PS', () => {
    // PS intermedi: il minimo (0,03 × PS) e il tetto (0,05 × PS) non contano
    expect(bossBiggestHit(data, tab, g1, 0, input({ mitigate: same, stats: { maxHp: midData } }))).toBeCloseTo(rawMax, 9)
    // PS minimi: il tetto più alto dei colpi
    expect(bossBiggestHit(data, tab, g1, 0, input({ mitigate: same, stats: { maxHp: 1 } }))).toBeCloseTo(0.05, 9)
    // PS enormi: il minimo più alto (0,03 × PS), × il moltiplicatore del livello sotto bigFloor
    const huge = 1e9
    expect(bossBiggestHit(data, tab, g1, 0, input({ mitigate: same, stats: { maxHp: huge } }))).toBeCloseTo(0.03 * huge, 3)
    const t2 = pressureTable(data, 'prato', 2)!
    expect(bossBiggestHit(data, t2, t2.guardians![1]!, 0, input({ mitigate: same, stats: { maxHp: huge } }))).toBeCloseTo(0.03 * k.strikeTier[2]! * huge, 3)
    // la mitigazione riduce anche il minimo, di floorMitigation × la parte mitigata
    expect(bossBiggestHit(data, tab, g1, 0, input({ mitigate: r => r / 2, stats: { maxHp: huge } }))).toBeCloseTo(0.03 * (1 - k.floorMitigation / 2) * huge, 3)
    // più tardi nella zona il danno del direttore cresce
    const late = bossBiggestHit(data, tab, g1, data.director!.stageSeconds, input({ mitigate: same, stats: { maxHp: midData } }))!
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
    expect(fightGuardian(data, tab, g1, 0, input(), runStart(input()), 10)).toBeNull()
  })
  test('un colpo ogni 2,8 s dal risveglio per tutta la lotta, ognuno × BOSS_STRIKE_HIT', () => {
    // 10 s: colpi a 0; 2,8; 5,6; 8,4 → 4 × 0,5 × 0,2 = 0,4 dei PS
    expect(after(harsh, at(), 10).hp).toBeCloseTo(1 - 4 * BOSS_STRIKE_HIT * 0.2, 9)
    expect(after(harsh, at(), 2.8).hp).toBeCloseTo(1 - BOSS_STRIKE_HIT * 0.2, 9)
    expect(after(harsh, at(), 2.81).hp).toBeCloseTo(1 - 2 * BOSS_STRIKE_HIT * 0.2, 9)
  })
  test('schivata × evade sui colpi (senza il dato: piena)', () => {
    const ev = at({ evasion: 0.4 })
    expect(after({ ...harsh, bossStrikes: { ...harsh.bossStrikes!, evade: 0.5 } }, ev, 10).hp).toBeCloseTo(1 - 4 * 0.1 * (1 - 0.4 * 0.5), 9)
    expect(after(harsh, ev, 10).hp).toBeCloseTo(1 - 4 * 0.1 * (1 - 0.4), 9)
  })
  test('tra un colpo e l\'altro le cure; ferita: cure × woundHeal per wound s dopo ogni colpo', () => {
    const heal = 0.01 * mid
    expect(after(harsh, at({}, { heal }), 10).hp).toBeCloseTo(1 - 0.4 + 0.01 * 10, 9)
    // ferita di 4 s (livello 0) più lunga dell'intervallo: sempre ferito → cure dimezzate
    const wounded: GameData = { ...harsh, bossStrikes: { ...harsh.bossStrikes!, wound: [4, 5, 6], woundHeal: 0.5 } }
    expect(after(wounded, at({}, { heal }), 10).hp).toBeCloseTo(1 - 0.4 + 0.5 * 0.01 * 10, 9)
    // ferita di 1 s: 4 s feriti e 6 s pieni su 10
    const short: GameData = { ...harsh, bossStrikes: { ...harsh.bossStrikes!, wound: [1], woundHeal: 0.5 } }
    expect(after(short, at({}, { heal }), 10).hp).toBeCloseTo(1 - 0.4 + 0.01 * (0.5 * 4 + 6), 9)
    // le cure non superano i PS + scudo
    expect(after(harsh, at({}, { heal: mid }), 10).hp).toBeCloseTo(1, 9)
  })
  test('a 0 PS si perde; un salvataggio (con la sua invulnerabilità) rimette in piedi, una volta', () => {
    // 30 s: 11 colpi da 0,1 → morto all'undicesimo
    const lost = after(harsh, at(), 30)
    expect(lost.won).toBe(false)
    expect(lost.dead).toBe(true)
    expect(lost.hp).toBe(0)
    // revive inventato: torna a metà dei PS con 3 s di invulnerabilità (salta il colpo dopo), una sola volta
    const once: Rescue = { key: 'x', frac: 0.5, flat: 0, iframes: 3, perZone: false, cd: Infinity }
    const saved = after(harsh, at({}, { rt: rtWith([once]) }), 30)
    expect(saved.won).toBe(true)
    // morto al 10° colpo (25,2 s), invulnerabile al colpo di 28 s: restano 0,5
    expect(saved.hp).toBeCloseTo(0.5, 9)
    const longer = after(harsh, at({}, { rt: rtWith([once]) }), 60)
    expect(longer.won).toBe(false)
    // senza DPS sui boss la lotta non finisce: si perde
    expect(after(harsh, at(), Infinity).won).toBe(false)
  })
  const strong = (o: Partial<PressureInput['stats']> = {}, mitigate: PressureInput['mitigate'] = same, heal = 0) =>
    input({ clearDps: 1e6, taken: 0, heal, meterDps: 2000, bossDps: 2000, mitigate, stats: { maxHp: 1, ...o } })
  test('Speedrun: chi non regge la lotta muore al primo guardiano; cure o mitigazione lo salvano; i PS passano alla lotta dopo', () => {
    // lotta di 18 s (tetto 20 − riserva 2): 7 colpi da 0,5 × 0,4 → 1,4 PS
    const fails = simulateSpeedrun(harsh, hTab, strong())!
    expect(fails.completed).toBe(false)
    expect(fails.margin).toBe(0)
    // morto durante la prima lotta (le ondate intanto continuano: il tempo avanza)
    expect(fails.survivedSec).toBeGreaterThan(0)
    expect(fails.survivedSec).toBeLessThan(18)
    // 0,1 PS/s: 0,28 tra un colpo e l'altro > 0,2 del colpo
    expect(simulateSpeedrun(harsh, hTab, strong({}, same, 0.1))!.completed).toBe(true)
    // danno quasi tutto mitigato: resta il minimo ridotto
    expect(simulateSpeedrun(harsh, hTab, strong({ maxHp: rawMax / 0.2 }, r => r / 10, 0.01 * rawMax / 0.2))!.completed).toBe(true)
    // senza controllo (nessuna mitigazione passata) la stessa build finisce
    expect(simulateSpeedrun(harsh, hTab, { ...strong(), mitigate: undefined })!.completed).toBe(true)
    // PS che passano: con uno scudo che regge la prima lotta ma non tre, si muore più avanti
    const pool = simulateSpeedrun(harsh, hTab, strong({ shieldMax: 0.6 }))!
    expect(pool.completed).toBe(false)
  })
  test('KO: chi non regge il primo guardiano nemmeno andandoci subito resta a fare KO e muore in zona 1; le cure lo salvano', () => {
    const fails = simulateKos(harsh, hTab, strong())
    const ok = simulateKos(harsh, hTab, strong({}, same, 0.1))
    expect(fails.completed).toBe(false)
    expect(fails.survivedSec).toBeLessThanOrEqual(data.director!.stageSeconds)
    expect(fails.kos).toBeGreaterThan(0)
    expect(ok.completed).toBe(true)
    expect(ok.kos).toBeGreaterThan(0)
  })
  test('KO: il guardiano si sveglia quando vuoi, quindi si va da lui prima che le ondate tolgano i PS per reggerlo', () => {
    const base = input({ clearDps: 100, taken: 0.2, heal: 8, meterDps: 2000, bossDps: 2000, stats: { maxHp: 100, shieldMax: 100 } })
    // senza controllo dei colpi si resta tutta la zona e le ondate uccidono; col controllo si parte prima e si completa
    const stays = simulateKos(harsh, hTab, base), leaves = simulateKos(harsh, hTab, { ...base, mitigate: same })
    expect(stays.completed).toBe(false)
    expect(leaves.completed).toBe(true)
    expect(leaves.margin).toBeGreaterThan(0)
  })
  test('dalla valutazione: colpi nei dati → controllo segnalato con quel che resta fuori; senza → danno dei boss non valutato', () => {
    const brutal: GameData = { ...data, bossStrikes: { ...k, bossDmg: 1e6, hits: [[1, 0.1, 0.9]] } }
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
  }, 30000)
  test("la richiesta all'ottimizzatore porta la difficoltà nella build", () => {
    const req = { monKey: 'bulbasaur', objective: 'damage' as const, level: 40, fourthSlot: false, map: 'prato', beamWidth: 10 }
    expect(optimize(data, { ...req, difficulty: 2 }).build.difficulty).toBe(2)
    expect(optimize(data, req).build.difficulty).toBeUndefined()
  }, 30000)
})

describe('contatore, élite, cure tardive e fasi (Round 10)', () => {
  const d0 = data.director!
  test('contatore del DPS recente: al più la vita di un nemico del passo (élite comprese), mai più del DPS della build', () => {
    const st = tab.steps[tab.zoneStart[1]!]!
    const cap = st.hp * (1 + st.elite * (d0.eliteHp - 1))
    expect(meterAt(tab, 1, 0, input({ meterDps: 1e12 }))).toBeCloseTo(cap, 6)
    expect(meterAt(tab, 1, 0, input({ meterDps: cap / 2 }))).toBeCloseTo(cap / 2, 9)
    // la difficoltà della build moltiplica la vita dei nemici, quindi anche il tetto del contatore
    expect(meterAt(tab, 1, 0, input({ meterDps: 1e12, stats: { difficulty: 2 } }))).toBeCloseTo(2 * cap, 6)
    // oltre il tetto più DPS sulle ondate non allunga la vita del guardiano
    const g = tab.guardians![1]!
    expect(guardianSeconds(data, tab, g, 0, input({ meterDps: 1e12, bossDps: 100 }))).toBe(guardianSeconds(data, tab, g, 0, input({ meterDps: 1e15, bossDps: 100 })))
  })
  test('leggendario: contatore dalle ondate di fine zona 3 o, se più alto, dal guardiano 3 (vita / tetto della lotta)', () => {
    const x = input({ meterDps: 1e12, bossDps: 1e12 })
    const g3 = tab.guardians![2]!, f = data.bossFights!
    const fromBoss = g3.hp.reduce((a, h) => a + h, 0) / g3.hp.length / f.capSecs[2]!
    const meter = Math.max(meterAt(tab, 2, d0.stageSeconds, x), fromBoss)
    expect(legendarySeconds(data, tab, x)).toBeCloseTo(bossFightSeconds(data, tab.legendary!, 0, 1, meter, 1e12), 9)
    // DPS sui boss basso: dal guardiano non si registra più di quanto si fa
    const slow = input({ meterDps: 1, bossDps: 1 })
    expect(legendarySeconds(data, tab, slow)).toBeCloseTo(bossFightSeconds(data, tab.legendary!, 0, 1, 1, 1), 9)
  })
  test('élite: in zona 1 nessuna nei primi eliteSafeSecs s; probabilità + eliteDifficulty × (difficoltà − 1)', () => {
    const d: GameData = { ...data, director: { ...d0, eliteDifficulty: 0.07, eliteSafeSecs: 60 } }
    const t = pressureTable(d, 'prato')!
    const z0 = t.steps.slice(t.zoneStart[0]!, t.zoneEnd[0]!)
    for (const st of z0.filter(s => s.t < 60)) expect([st.elite, st.eliteDiff]).toEqual([0, 0])
    for (const st of z0.filter(s => s.t >= 60)) expect(st.eliteDiff).toBe(0.07)
    expect(t.steps[t.zoneStart[1]!]!.elite).toBeGreaterThan(0)
    expect(t.steps[t.zoneStart[1]!]!.eliteDiff).toBe(0.07)
    // senza i dati: élite dal primo passo
    expect(tab.steps[0]!.t < 60 && tab.steps[0]!.elite > 0).toBe(true)
    // difficoltà 1: nulla cambia; difficoltà 2: più élite (più vita) → il contatore vede di più
    const st = t.steps[t.zoneStart[1]!]!
    const m = (dd: number) => meterAt(t, 1, 0, input({ meterDps: 1e12, stats: { difficulty: dd } })) / dd
    expect(m(2) / st.hp).toBeCloseTo(1 + (st.elite + 0.07) * (d0.eliteHp - 1), 9)
    expect(m(1) / st.hp).toBeCloseTo(1 + st.elite * (d0.eliteHp - 1), 9)
    const kos = (dd: GameData) => simulateKos(dd, pressureTable(dd, 'prato')!, input({ clearDps: 300, taken: 0, stats: { difficulty: 2 } })).kos
    expect(kos(d)).toBeLessThan(kos(data))
  })
  test('élite: il danno contro le élite (eliteDamage) le rende più fragili → più KO', () => {
    const x = (e: number) => simulateKos(noOvertime, pressureTable(noOvertime, 'prato')!, input({ clearDps: 300, taken: 0, stats: { eliteDamage: e } })).kos
    expect(x(2)).toBeGreaterThan(x(1))
    expect(x(1)).toBeCloseTo(simulateKos(noOvertime, pressureTable(noOvertime, 'prato')!, input({ clearDps: 300, taken: 0 })).kos, 9)
  })
  test('senza fine: le cure calano con l\'orologio oltre healDecayFrom min, fino a healDecayFloor', () => {
    const e = data.endless!
    const d: GameData = { ...data, endless: { ...e, healDecayFloor: 0.3, healDecayRate: 0.025, healDecayFrom: 30 } }
    const a = endlessTable(data, 'prato')!, b = endlessTable(d, 'prato')!
    const clockOf = (t: number) => { const m = t / 60; return m <= e.clockKnee ? m : e.clockKnee + e.clockSlope * (m - e.clockKnee) }
    let floor = false
    a.steps.forEach((s, i) => {
      const want = Math.max(0.3, 1 - 0.025 * Math.max(0, clockOf(s.t) - 30))
      if (want === 0.3) floor = true
      expect(b.steps[i]!.heal).toBeCloseTo(s.heal * want, 12)
    })
    expect(floor).toBe(true)
    // con cure che contano, meno cure tardive → non si sopravvive di più
    const x = input({ clearDps: 2000, taken: 0.3, heal: 5, stats: { maxHp: 300 } })
    expect(simulateEndless(b, x).survivedSec).toBeLessThanOrEqual(simulateEndless(a, x).survivedSec)
  })
  test('KO a fasi: zona 1, 2, 3 con le build di Inizio, Metà, Fine; oltre e nel santuario la build finale', () => {
    const strong = input({ clearDps: 2000, taken: 0.01, heal: 1, meterDps: 2000, bossDps: 2000, stats: { maxHp: 300 } })
    const weak = { ...strong, clearDps: 200 }
    const all = simulateKos(data, tab, strong)
    // fasi uguali alla finale: stessa partita
    const same = simulateKos(data, tab, strong, [{ ...strong }, { ...strong }, { ...strong }])
    expect(same.kos).toBeCloseTo(all.kos, 6)
    expect(same.completed).toBe(all.completed)
    // Inizio e Metà più deboli: meno KO
    expect(simulateKos(data, tab, strong, [weak, weak]).kos).toBeLessThan(all.kos)
    expect(simulateKos(data, tab, strong, [weak]).kos).toBeGreaterThan(simulateKos(data, tab, strong, [weak, weak]).kos)
  })
  test('KO a fasi: i KO e l\'esperienza di un passo rifiutato (si va dal guardiano prima) non arrivano a onKills', () => {
    const harsh: GameData = { ...noOvertime, bossStrikes: { ...data.bossStrikes!, hits: [[1.6, 0.12, 0.4], [1, 0.05, 0.2]] } }
    const t = pressureTable(harsh, 'prato')!
    let seen = 0
    const x = input({ clearDps: 100, taken: 0.2, heal: 8, meterDps: 2000, bossDps: 2000, mitigate: r => r, stats: { maxHp: 100, shieldMax: 100 }, onKills: (k, _x, boss) => { if (!boss) seen += k } })
    const r = simulateKos(harsh, t, x)
    expect(r.completed).toBe(true)
    // si è partiti prima della fine di almeno una zona
    expect(r.survivedSec).toBeLessThan(CLASSIC_ZONES * data.director!.stageSeconds)
    expect(seen).toBeCloseTo(r.kos, 6)
  })
  test('senza fine a fasi: i primi tratti di phaseSecs s con Inizio, Metà, Fine; poi la build finale', () => {
    const et = endlessTable(data, 'prato')!
    const strong = input({ clearDps: 3000, taken: 0.05, heal: 3, stats: { maxHp: 500 } })
    const fragile = { ...strong, clearDps: 1, heal: 0, stats: { ...strong.stats, maxHp: 100 } }
    const all = simulateEndless(et, strong)
    expect(simulateEndless(et, strong, [{ ...strong }, { ...strong }], 600).survivedSec).toBeCloseTo(all.survivedSec, 6)
    const early = simulateEndless(et, strong, [fragile], 600)
    expect(early.survivedSec).toBeLessThan(600)
    expect(early.survivedSec).toBeGreaterThan(20)
    // la fase fragile finisce prima di morire: dopo si gioca la build finale
    expect(simulateEndless(et, strong, [fragile], 10).survivedSec).toBeGreaterThan(early.survivedSec)
  })
})
