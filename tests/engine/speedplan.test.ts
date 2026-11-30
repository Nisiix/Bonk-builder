import { describe, test, expect } from 'vitest'
import { MAP_SIZE_DEFAULT, levelFromXp, mapCount, xpToNext } from '../../src/engine/economy'
import { buildPicks, levelUps, optimize } from '../../src/engine/optimizer'
import { guardianAt, pressureTable } from '../../src/engine/pressure'
import { FARM_MAX, FARM_STEP, PLAYER_SPEED, SANCTUARY_WALK, altarDistance, ladderOf, speedPhases, speedPlan, speedRunAt, walkLadder } from '../../src/engine/speedplan'
import type { Build } from '../../src/engine/types'
import { farmFixture, fixtureData } from '../fixtures/game-data.fixture'

const map = fixtureData.maps![0]!.key

const farmBuild: Build = {
  monKey: 'bulbasaur', level: 40, map, labMax: true, moves: ['razor-leaf', 'solar-beam', 'vine-whip'], unions: [],
  items: { 'muscle-band': 2 }, relics: [], vitamins: { protein: 10 },
}

describe('Speedrun col farm: tragitti e mappa (dal gioco)', () => {
  test('altare a metà della fascia di raggi, lato del mapa che scala casse e Super Ball', () => {
    expect(altarDistance(280)).toBeCloseTo(0.76 * (140 - 17), 9)
    expect(altarDistance(20)).toBe(0)
    expect(mapCount(14)).toBe(14)
    expect(mapCount(14, MAP_SIZE_DEFAULT)).toBe(14)
    expect(mapCount(14, 360)).toBe(19)
    expect(mapCount(3, 840)).toBe(15)
    expect(SANCTUARY_WALK / PLAYER_SPEED).toBeGreaterThan(5)
  })
  test('modalità senza fine: esperienza per livello che cresce oltre il livello 60', () => {
    for (const L of [1, 30, 60]) expect(xpToNext(L, true)).toBe(xpToNext(L))
    expect(xpToNext(70, true) / xpToNext(70)).toBeCloseTo(1.008 ** 10, 3)
    const xp = 5e6
    expect(levelFromXp(xp, true)).toBeLessThan(levelFromXp(xp))
  })
  test('guardiano svegliato tardi: più vita (curva della zona al tempo di quel momento)', () => {
    const tab = pressureTable(fixtureData, map)!
    const early = guardianAt(fixtureData, tab, 0, 0)!, late = guardianAt(fixtureData, tab, 0, 600)!
    expect(late.hp[0]!).toBeGreaterThan(early.hp[0]!)
    expect(guardianAt(fixtureData, tab, 0, 600)).toBe(late)
  })
})

describe('Speedrun col farm: scala della build', () => {
  test('budget più grandi danno build che contengono quelle più piccole', () => {
    const l = ladderOf(fixtureData, farmBuild, 4)
    let prev = walkLadder(l, { level: 1, balls: 0, relics: 0, unions: 0 }, 6)
    expect(Object.keys(prev.moves)).toHaveLength(1)
    for (let level = 2; level <= 40; level += 3) {
      const cur = walkLadder(l, { level, balls: level, relics: 0, unions: 0 }, 6)
      for (const [k, n] of Object.entries(prev.moves)) expect(cur.moves[k] ?? 0).toBeGreaterThanOrEqual(n)
      for (const [k, n] of Object.entries(prev.vitamins)) expect(cur.vitamins[k] ?? 0).toBeGreaterThanOrEqual(n)
      for (const [k, n] of Object.entries(prev.items)) expect(cur.items[k] ?? 0).toBeGreaterThanOrEqual(n)
      prev = cur
    }
  })
})

describe('Speedrun col farm: quanto farmare', () => {
  const data = farmFixture()
  const p = speedPlan(data, farmBuild, 4, 6)!
  // con la Ultimate (che a livello basso pesa molto) in questa mappa piccola farmare il primo minuto non paga più:
  // il piano può svegliare il primo guardiano appena arriva, mai all'ultimo
  test('il piano sveglia il primo guardiano non all\'ultimo', () => {
    expect(p).not.toBeNull()
    const a = p.legs[0]!
    expect(a.wakeSec).toBeGreaterThanOrEqual(a.travelSec)
    expect(a.wakeSec).toBeLessThan(FARM_MAX)
    expect(p.legs).toHaveLength(3)
    expect(p.totalSec).toBeCloseTo(p.legs.at(-1)!.endSec + p.sanctuarySec + p.legendarySec, 6)
  })
  test('più farm accorcia la lotta, ma oltre un certo punto allunga la corsa', () => {
    const others = p.legs.slice(1).map(l => l.wakeSec)
    const at = (farm: number) => speedRunAt(data, farmBuild, [Math.max(farm, p.legs[0]!.travelSec), ...others], 4, 6)
    const none = at(0)!, some = at(FARM_STEP)!, lots = at(5 * FARM_STEP)!
    expect(some.legs[0]!.fightSec).toBeLessThan(none.legs[0]!.fightSec)
    expect(lots.legs[0]!.fightSec).toBeLessThanOrEqual(some.legs[0]!.fightSec)
    expect(lots.totalSec).toBeGreaterThan(some.totalSec)
    // l'ottimo del piano non è peggiore di nessuna di queste corse
    for (const q of [none, some, lots]) expect(p.totalSec).toBeLessThanOrEqual(q.totalSec + 1e-9)
  })
  test('fasi dal piano: Inizio e Metà sono le build ai primi due guardiani, Fine quella del santuario', () => {
    const ph = speedPhases(data, p)
    expect(ph.map(x => x.key)).toEqual(['inizio', 'meta', 'fine'])
    expect(ph[0]!.level).toBe(p.legs[0]!.level)
    expect(ph[1]!.level).toBe(p.legs[1]!.level)
    expect(ph[2]!.level).toBe(p.level)
    expect(ph[0]!.notes.join(' ')).toContain('Zona 1')
    expect(ph[2]!.notes[0]).toContain('ingresso del santuario')
  })
})

describe('livello della build dalla partita (Sopravvivenza) e profilo rapido', () => {
  test('Sopravvivenza: il livello è quello raggiunto nella modalità senza fine', () => {
    const r = optimize(fixtureData, { monKey: 'bulbasaur', objective: 'survival', level: 40, fourthSlot: true, labMax: true, map, levelFromRun: true })
    expect(r.levelBasis.fromRun).toBe(true)
    expect(r.levelBasis.reached).not.toBeNull()
    expect(r.build.level).toBe(r.levelBasis.used)
  }, 60000)
  test('profilo rapido: build valida nel budget, punteggio finito', () => {
    const req = { monKey: 'bulbasaur', objective: 'damage' as const, level: 40, fourthSlot: true, labMax: true, map }
    const fast = optimize(fixtureData, { ...req, profile: 'fast' })
    expect(fast.build.moves.length).toBeGreaterThan(0)
    expect(buildPicks(fast.build)).toBeLessThanOrEqual(levelUps(40))
    expect(Number.isFinite(fast.score.total)).toBe(true)
  }, 60000)
})
