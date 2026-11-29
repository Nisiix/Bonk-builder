// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import GameCode from '../../src/ui/components/GameCode.vue'
import { decodeGameCode } from '../../src/gameCode'
import type { GameIds } from '../../src/gameCode'
import { makeNames } from '../../src/ui/names'
import type { Build } from '../../src/engine/types'
import { fixtureData } from '../fixtures/game-data.fixture'

const names = makeNames(fixtureData)
const ids: GameIds = { version: 'fixture', members: { bulbasaur: 1 }, moves: { 'razor-leaf': 75, 'solar-beam': 76, 'vine-whip': 22 } }
const build: Build = { monKey: 'bulbasaur', level: 40, moves: ['razor-leaf', 'vine-whip'], unions: [], items: {}, relics: [], vitamins: {}, difficulty: 0 }

describe('codice per il gioco nella pagina', () => {
  it('mostra il codice, i passaggi del gioco e lo copia', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const w = mount(GameCode, { props: { build, data: fixtureData, ids, names, mode: 'KO' } })
    const code = (w.find('textarea').element as HTMLTextAreaElement).value
    expect(decodeGameCode(code)).toMatchObject({ m: 1, p: [[75, 22], [], [], [], [], []], n: 'Bonk builder · KO · Normale' })
    for (const step of ['«Build»', '«Le mie build»', '«Importa codice»', '«Vedi la build»', '«Copia build»']) expect(w.text()).toContain(step)
    await w.find('button').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith(code)
    expect(w.text()).toContain('Codice copiato.')
  })

  it('senza identificativi spiega perché il codice manca', () => {
    const w = mount(GameCode, { props: { build, data: fixtureData, ids: null, names, mode: 'KO' } })
    expect(w.find('textarea').exists()).toBe(false)
    expect(w.text()).toContain('Codice per il gioco non disponibile')
  })
})
