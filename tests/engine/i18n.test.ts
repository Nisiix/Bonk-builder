import { describe, test, expect } from 'vitest'
import { translate, searchIndex } from '../../src/engine/i18n'
import { fixtureData } from '../fixtures/game-data.fixture'
import type { GameData } from '../../src/engine/types'

describe('translate', () => {
  test('traduce', () => expect(translate('Fotosíntesis', { 'Fotosíntesis': 'Fotosintesi' })).toEqual({ text: 'Fotosintesi', missing: false }))
  test('fallback ES', () => expect(translate('Hoja', {})).toEqual({ text: 'Hoja ·ES', missing: true }))
  test('nome già italiano resta invariato', () => expect(translate('Fotosintesi', { 'Fotosíntesis': 'Fotosintesi' })).toEqual({ text: 'Fotosintesi', missing: false }))
  test('prestazioni: 2000 traduzioni mancanti su un dizionario di 15 000 voci in meno di 50 ms', () => {
    const dict: Record<string, string> = {}
    for (let i = 0; i < 15_000; i++) dict[`Voz ${i}`] = `Voce ${i}`
    const t = performance.now()
    for (let i = 0; i < 2000; i++) translate(`Pokémon ${i}`, dict)
    expect(performance.now() - t).toBeLessThan(50)
    expect(translate('Voce 14999', dict)).toEqual({ text: 'Voce 14999', missing: false })
    expect(translate('Pokémon 1', dict)).toEqual({ text: 'Pokémon 1 ·ES', missing: true })
  })
})

describe('searchIndex', () => {
  const search = searchIndex(fixtureData)
  test('ricerca su IT ed ES, senza accenti', () => {
    expect(search('fotosintesis')[0].key).toBe('photosynthesis')
    expect(search('Fotosíntesis')[0].key).toBe('photosynthesis')
    expect(search('fotosintesi')[0]).toMatchObject({ kind: 'passive', key: 'photosynthesis' })
  })
  test('query vuota restituisce []', () => {
    expect(search('')).toEqual([])
    expect(search('   ')).toEqual([])
  })
  test('nomi spagnoli senza traduzione: non crashano, label con ·ES', () => {
    const r = search('rayo solar')
    expect(r[0]).toMatchObject({ kind: 'move', key: 'solar-beam' })
    expect(r[0].label).toBe('Rayo Solar ·ES')
  })
  test('ranking: esatto > prefisso > sottostringa, deterministico', () => {
    const data: GameData = { ...fixtureData, mons: [], items: [], relics: [], fusions: [], passives: [], dict: {},
      moves: [
        { ...fixtureData.moves[0], key: 'c', name: 'Zzabc' },
        { ...fixtureData.moves[0], key: 'b', name: 'Abcd' },
        { ...fixtureData.moves[0], key: 'a', name: 'Abc' },
      ] }
    const s = searchIndex(data)
    expect(s('abc').map(x => x.key)).toEqual(['a', 'b', 'c'])
    expect(s('abc')).toEqual(s('abc'))
  })
  test('nome duplicato ES/IT: nessun duplicato per la stessa chiave', () => {
    const data: GameData = { ...fixtureData, mons: [], items: [], relics: [], fusions: [], moves: [], passives: [
      { ...fixtureData.passives[0], key: 'p1', name: 'Fotosíntesis' },
      { ...fixtureData.passives[0], key: 'p2', name: 'Fotosintesi' },
    ], dict: { 'Fotosíntesis': 'Fotosintesi' } }
    const r = searchIndex(data)('fotosintesi')
    expect(r.map(x => x.key).sort()).toEqual(['p1', 'p2'])
    expect(r.every(x => x.label === 'Fotosintesi')).toBe(true)
  })
  test('senza dict non crasha', () => {
    const { dict, ...rest } = fixtureData
    expect(() => searchIndex(rest as GameData)('hoja')).not.toThrow()
  })
})
