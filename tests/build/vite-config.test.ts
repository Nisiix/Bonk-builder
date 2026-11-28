import { describe, expect, test } from 'vitest'
import { gameDataSource } from '../../vite.config'

describe('origine dei dati di gioco nella build', () => {
  test('BONK_FIXTURE=1 vince anche se data/game-data.json esiste (test:e2e mai sui dati veri)', () => {
    expect(gameDataSource({ BONK_FIXTURE: '1' }, true)).toBe('fixture')
    expect(gameDataSource({ BONK_FIXTURE: '1' }, false)).toBe('fixture')
  })
  test('senza BONK_FIXTURE: dati veri se presenti, altrimenti mancanti', () => {
    expect(gameDataSource({}, true)).toBe('real')
    expect(gameDataSource({}, false)).toBe('missing')
    expect(gameDataSource({ BONK_FIXTURE: '0' }, true)).toBe('real')
  })
  test('in Vitest sempre la fixture', () => expect(gameDataSource({ VITEST: 'true' }, true)).toBe('fixture'))
})
