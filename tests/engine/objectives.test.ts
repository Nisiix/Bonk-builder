import { describe, test, expect } from 'vitest'
import { ARMOR_IS_ESTIMATED, FUSION_IS_ESTIMATED, UNION_BONUS_UNMODELED } from '../../src/engine/combat'
import { LEADERBOARD_MODE, OBJECTIVE_WEIGHTS, evaluate, scoreTotal } from '../../src/engine/objectives'
import type { Build, Objective } from '../../src/engine/types'
import { fixtureData as data } from '../fixtures/game-data.fixture'

const b: Build = {
  monKey: 'bulbasaur', level: 5,
  moves: ['razor-leaf', 'solar-beam', 'tackle'],
  unions: [['razor-leaf', 'solar-beam']],
  items: { 'oran-berry': 2, 'rage-candy-bar': 1, 'muscle-band': 1 },
  relics: ['ancient-amber'],
  vitamins: { damage: 0.1 },
}

describe('obiettivi', () => {
  test('pesi e classifiche verbatim', () => {
    expect(OBJECTIVE_WEIGHTS).toEqual({
      survival: { dps: 0.25, ehp: 0.6, clear: 0.15 },
      speed: { dps: 0.3, ehp: 0.15, clear: 0.55 },
      damage: { dps: 0.8, ehp: 0.15, clear: 0.05 },
    })
    expect(LEADERBOARD_MODE).toEqual({ survival: ['endless'], speed: ['time'], damage: ['kills', 'bossrush'] })
  })

  test('survival premia l\'armatura più di damage', () => {
    const plus: Build = { ...b, vitamins: { ...b.vitamins, armor: 20 } }
    const gain = (o: Objective) => evaluate(plus, data, o).total - evaluate(b, data, o).total
    expect(gain('survival')).toBeGreaterThan(gain('damage'))
    expect(gain('damage')).toBeGreaterThan(0)
  })

  test('contributi ordinati e con etichetta italiana', () => {
    const r = evaluate(b, data, 'damage')
    for (let i = 1; i < r.contributions.length; i++) expect(r.contributions[i - 1].delta).toBeGreaterThanOrEqual(r.contributions[i].delta)
    const labels = r.contributions.map(c => c.label)
    expect(labels).toContain('Mossa: Foglielama')
    expect(labels).toContain('Unione: Foglielama + Rayo Solar ·ES → Raggio Floreale')
    expect(labels).toContain('Strumento: Bacca Arancia')
    expect(labels).toContain('Reliquia: Ámbar Antiguo ·ES')
    expect(labels).toContain('Passiva: Fotosintesi')
    expect(labels).toContain('Vitamina: damage')
    expect(r.contributions.find(c => c.source === 'razor-leaf')!.delta).toBeGreaterThan(0)
  })

  test('estimated riflette armatura/fusioni stimate', () => {
    expect(ARMOR_IS_ESTIMATED).toBe(false)
    expect(evaluate(b, data, 'survival').estimated).toBe(FUSION_IS_ESTIMATED) // b ha un'Unione
    expect(evaluate({ ...b, unions: [] }, data, 'survival').estimated).toBe(false)
  })

  test('estimatedSources: effetti speciali con costanti provvisorie', () => {
    expect(evaluate(b, data, 'damage').estimatedSources).toEqual(['rage-candy-bar'])
    expect(evaluate(b, data, 'survival').estimatedSources).toEqual([])
  })

  test('deterministico', () => expect(evaluate(b, data, 'speed')).toEqual(evaluate(b, data, 'speed')))

  test('unmodeled: effetto condizionale e bonus Unione', () => {
    const u = evaluate(b, data, 'survival').unmodeled
    expect(u.some(x => x.source === 'rage-candy-bar')).toBe(true)
    expect(evaluate(b, data, 'damage').unmodeled.some(x => x.source === 'rage-candy-bar')).toBe(false)
    expect(u).toContainEqual({ source: 'razor-leaf+solar-beam', reason: UNION_BONUS_UNMODELED })
  })

  test('mon bilanciato senza passiva funziona', () => {
    const r = evaluate({ monKey: 'eevee', level: 1, moves: ['tackle'], unions: [], items: {}, relics: [], vitamins: {} }, data, 'survival')
    expect(Number.isFinite(r.total)).toBe(true)
    expect(r.axes.dps).toBeGreaterThan(0)
    expect(r.contributions.map(c => c.label)).toEqual(['Mossa: Placaje ·ES'])
  })

  test('mossa sconosciuta: non valutata, senza crash', () => {
    const r = evaluate({ ...b, moves: ['tackle', 'nope'], unions: [] }, data, 'damage')
    expect(r.unmodeled.some(x => x.source === 'nope')).toBe(true)
  })

  test('unione con mosse fuori dalla build: non valutata', () => {
    const r = evaluate({ ...b, moves: ['tackle'] }, data, 'damage')
    expect(r.unmodeled.some(x => x.source === 'razor-leaf+solar-beam' && x.reason !== UNION_BONUS_UNMODELED)).toBe(true)
  })

  test('scoreTotal coincide con evaluate().total', () => {
    for (const o of ['survival', 'speed', 'damage'] as Objective[]) expect(scoreTotal(b, data, o)).toBe(evaluate(b, data, o).total)
  })
})
