// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import OverlayButton from '../../src/ui/components/OverlayButton.vue'
import { loadOverlayState, overlayPhases, overlayStorageKey, phaseEntries, remaining } from '../../src/ui/overlay'
import { makeNames } from '../../src/ui/names'
import type { BuildPhase } from '../../src/engine/phases'
import type { Build } from '../../src/engine/types'
import { fixtureData } from '../fixtures/game-data.fixture'

const names = makeNames(fixtureData)
const build: Build = {
  monKey: 'bulbasaur', level: 40, moves: ['razor-leaf', 'solar-beam', 'vine-whip'], unions: [['razor-leaf', 'solar-beam']],
  items: { 'muscle-band': 2 }, relics: ['lucky-coin'], vitamins: { protein: 2 }, difficulty: 0,
}
const phase = (key: BuildPhase['key'], p: Partial<BuildPhase>): BuildPhase & { label: string } => ({
  key, label: { inizio: 'Inizio', meta: 'Metà', fine: 'Fine' }[key], moves: [], unions: [], items: {}, relics: [], vitamins: {},
  fusionStars: {}, notes: [], economy: [], monKey: 'bulbasaur', ...p,
} as unknown as BuildPhase & { label: string })
const phases = [
  phase('inizio', { moves: [{ key: 'razor-leaf', level: 1 }, { key: 'vine-whip', level: 1 }], items: { 'oran-berry': 1 } }),
  phase('meta', { moves: [{ key: 'razor-leaf', level: 2 }, { key: 'solar-beam', level: 1 }], items: { 'muscle-band': 2 }, relics: ['lucky-coin'] }),
  phase('fine', { moves: [{ key: 'razor-leaf', level: 3 }, { key: 'solar-beam', level: 2 }], unions: [['razor-leaf', 'solar-beam']], items: { 'muscle-band': 2 }, relics: ['lucky-coin'], vitamins: { protein: 2 } }),
]

describe('voci dell\'overlay', () => {
  it('una fase dà mosse, Unioni, strumenti con le copie, Reliquie e vitamine', () => {
    const e = phaseEntries(phases[2], names)
    expect(e.map(x => [x.id, x.need])).toEqual([
      ['move:razor-leaf', 1], ['move:solar-beam', 1], ['union:razor-leaf+solar-beam', 1], ['item:muscle-band', 2], ['relic:lucky-coin', 1], ['vitamin:protein', 1],
    ])
    expect(e.find(x => x.kind === 'union')!.label).toBe(names.union('razor-leaf+solar-beam'))
  })
  it('senza fasi c\'è la sola build finale', () => {
    const list = overlayPhases([], build, names)
    expect(list).toHaveLength(1)
    expect(list[0].entries.map(x => x.id)).toContain('item:muscle-band')
  })
  it('restano le copie non ancora prese', () => {
    const e = phaseEntries(phases[1], names).find(x => x.id === 'item:muscle-band')!
    expect(remaining(e, {})).toBe(2)
    expect(remaining(e, { 'item:muscle-band': 1 })).toBe(1)
    expect(remaining(e, { 'item:muscle-band': 3 })).toBe(0)
  })
})

let w: VueWrapper | null = null
beforeEach(() => { localStorage.clear(); vi.useFakeTimers() })
afterEach(() => { w?.unmount(); w = null; document.body.innerHTML = ''; vi.useRealTimers() })

const buttons = () => [...document.body.querySelectorAll('button')]
const button = (text: string) => buttons().find(b => b.textContent?.trim() === text)!
const entry = (label: string) => buttons().find(b => b.classList.contains('bo__entry') && b.textContent?.includes(label))
const tick = async () => { vi.advanceTimersByTime(800); await flushPromises() }

describe('overlay della build', () => {
  async function open() {
    w = mount(OverlayButton, { props: { build, phases, names, mode: 'KO' }, attachTo: document.body })
    button('Overlay della build').click()
    await flushPromises()
    return document.body.querySelector('.overlay-float')!
  }

  it('senza finestra sempre in primo piano apre l\'overlay nella pagina, con le voci della prima fase', async () => {
    const box = await open()
    expect(box).toBeTruthy()
    expect(box.textContent).toContain('Questa finestra resta dentro la pagina')
    expect(entry(names.move('razor-leaf'))).toBeTruthy()
    expect(entry(names.item('oran-berry'))).toBeTruthy()
    expect(entry(names.relic('lucky-coin'))).toBeFalsy()
    expect(box.textContent).toContain('Da ottenere: 3')
  })

  it('un tocco rende la voce verde e poi la toglie; uno strumento si toglie dopo tutte le copie', async () => {
    await open()
    const leaf = names.move('razor-leaf')
    entry(leaf)!.click()
    await flushPromises()
    expect(entry(leaf)!.classList.contains('is-done')).toBe(true)
    await tick()
    expect(entry(leaf)).toBeFalsy()

    button('Metà').click()
    await flushPromises()
    // la mossa presa a inizio partita non torna; le voci di inizio partita non prese spariscono
    expect(entry(leaf)).toBeFalsy()
    expect(entry(names.item('oran-berry'))).toBeFalsy()
    const band = names.item('muscle-band')
    expect(entry(band)!.textContent).toContain('×2')
    entry(band)!.click()
    await tick()
    expect(entry(band)!.textContent).toContain('×1')
    entry(band)!.click()
    await tick()
    expect(entry(band)).toBeFalsy()
  })

  it('«Annulla l\'ultimo» rimette la voce, «Ricomincia» le rimette tutte; lo stato resta salvato', async () => {
    await open()
    const leaf = names.move('razor-leaf')
    const whip = names.move('vine-whip')
    entry(leaf)!.click(); await tick()
    entry(whip)!.click(); await tick()
    expect(loadOverlayState(overlayStorageKey(build, 'KO')).got).toEqual({ 'move:razor-leaf': 1, 'move:vine-whip': 1 })
    button('Annulla l\'ultimo').click(); await flushPromises()
    expect(entry(whip)).toBeTruthy()
    expect(entry(leaf)).toBeFalsy()
    button('Ricomincia').click(); await flushPromises()
    expect(entry(leaf)).toBeTruthy()
    expect(loadOverlayState(overlayStorageKey(build, 'KO')).got).toEqual({})
  })

  it('si chiude con ×', async () => {
    await open()
    ;(document.body.querySelector('.bo__x') as HTMLButtonElement).click()
    await flushPromises()
    expect(document.body.querySelector('.overlay-float')).toBeNull()
  })
})
