// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import GameCode from '../../src/ui/components/GameCode.vue'
import { decodeGameCode } from '../../src/gameCode'
import type { GameIds } from '../../src/gameCode'
import { makeNames } from '../../src/ui/names'
import type { Build } from '../../src/engine/types'
import { fixtureData } from '../fixtures/game-data.fixture'

const names = makeNames(fixtureData)
const ids: GameIds = { version: 'fixture', members: { bulbasaur: 1 }, moves: { 'razor-leaf': 75, 'solar-beam': 76, 'vine-whip': 22 } }
const build: Build = { monKey: 'bulbasaur', level: 40, moves: ['razor-leaf', 'vine-whip'], unions: [], items: {}, relics: [], vitamins: {}, difficulty: 0 }

let w: VueWrapper | null = null
afterEach(() => { w?.unmount(); w = null; document.body.innerHTML = '' })

const button = (text: string) => [...document.body.querySelectorAll('button')].find(b => b.textContent?.trim() === text)!

describe('codice per il gioco nel riepilogo', () => {
  it('il pulsante apre la finestra con codice, passaggi e regole, e copia il codice', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    w = mount(GameCode, { props: { build, data: fixtureData, ids, names, mode: 'KO' }, attachTo: document.body })
    const dialog = document.body.querySelector('dialog')!
    expect(dialog.open).toBe(false)

    button('Copia codice per il gioco').click()
    await flushPromises()
    expect(dialog.open).toBe(true)

    const code = (dialog.querySelector('textarea') as HTMLTextAreaElement).value
    expect(decodeGameCode(code)).toMatchObject({ m: 1, p: [[75, 22], [], [], [], [], []], n: 'Bonk builder · KO · Normale' })
    const text = dialog.textContent ?? ''
    for (const step of ['«Build»', '«Le mie build»', '«Importa codice»', '«Vedi la build»', '«Copia build»']) expect(text).toContain(step)
    expect(text).toContain('Regole')
    expect(text).toContain('accesso al tuo account')
    expect(text).toContain('8 mosse, 5 vitamine, 3 Unioni e 3 Reliquie')

    button('Copia codice').click()
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith(code)
    expect(dialog.textContent).toContain('Codice copiato.')

    button('Chiudi').click()
    await flushPromises()
    expect(dialog.open).toBe(false)
  })

  it('senza identificativi del gioco il pulsante non c\'è', () => {
    w = mount(GameCode, { props: { build, data: fixtureData, ids: null, names, mode: 'KO' }, attachTo: document.body })
    expect(document.body.textContent).not.toContain('Copia codice per il gioco')
    expect(document.body.querySelector('dialog')).toBeNull()
  })
})
