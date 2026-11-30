// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import OverlayButton from '../../src/ui/components/OverlayButton.vue'
import { OPACITY_DEFAULT, OPACITY_KEY, UNION_MOVE_LEVEL, loadOpacity, loadOverlayState, nextOpenPhase, overlayPhases, overlayStorageKey, phaseEntries, progressText, remaining, unionReadiness } from '../../src/ui/overlay'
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
  it('la fase da seguire è la prima con qualcosa da prendere', () => {
    const list = overlayPhases(phases, build, names)
    expect(nextOpenPhase(list, {})).toBe(0)
    expect(nextOpenPhase(list, { 'move:razor-leaf': 1, 'move:vine-whip': 1, 'item:oran-berry': 1 })).toBe(1)
    expect(nextOpenPhase(list, {}, 2)).toBe(2)
  })

  it('la trasparenza salvata resta nei limiti', () => {
    localStorage.clear()
    expect(loadOpacity()).toBe(OPACITY_DEFAULT)
    localStorage.setItem(OPACITY_KEY, '0.05')
    expect(loadOpacity()).toBe(0.3)
    localStorage.setItem(OPACITY_KEY, '0.6')
    expect(loadOpacity()).toBe(0.6)
  })

  it('una fase dà mosse e vitamine con il livello, Unioni con le ★, strumenti con le copie e Reliquie', () => {
    const e = phaseEntries({ ...phases[2], fusionStars: { 'razor-leaf+solar-beam': 2 } }, names)
    expect(e.map(x => [x.id, x.need])).toEqual([
      ['move:razor-leaf', UNION_MOVE_LEVEL], ['move:solar-beam', UNION_MOVE_LEVEL], ['union:razor-leaf+solar-beam', 2],
      ['item:muscle-band', 2], ['relic:lucky-coin', 1], ['vitamin:protein', 2],
    ])
    expect(e.find(x => x.kind === 'union')!.label).toBe(names.union('razor-leaf+solar-beam'))
    expect(e.find(x => x.id === 'move:razor-leaf')!.forUnion).toBe(true)
    expect(progressText(e[0], { 'move:razor-leaf': 3 })).toBe(`Liv. 3/${UNION_MOVE_LEVEL}`)
    expect(progressText(e[3], { 'item:muscle-band': 1 })).toBe('1/2')
  })
  it('le mosse di un\'Unione che arriva dopo lo dicono già nelle fasi prima', () => {
    const list = overlayPhases(phases, build, names)
    expect(list[1].entries.find(x => x.id === 'move:solar-beam')).toMatchObject({ need: 1, unionLater: true })
    expect(list[2].entries.find(x => x.id === 'move:solar-beam')).toMatchObject({ need: UNION_MOVE_LEVEL, forUnion: true })
  })
  it('l\'Unione è pronta solo con le due mosse al livello massimo', () => {
    const u = phaseEntries(phases[2], names).find(x => x.kind === 'union')!
    expect(unionReadiness(u, { 'move:razor-leaf': UNION_MOVE_LEVEL, 'move:solar-beam': 5 })).toEqual({ levels: [UNION_MOVE_LEVEL, 5], ready: false })
    expect(unionReadiness(u, { 'move:razor-leaf': UNION_MOVE_LEVEL, 'move:solar-beam': UNION_MOVE_LEVEL }).ready).toBe(true)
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
const entry = (label: string) => buttons().find(b => b.classList.contains('bo__entry') && b.querySelector('.bo__name')?.textContent?.trim() === label)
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
    expect(box.textContent).toContain('Fuori dalla pagina')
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
    // la mossa torna con il livello raggiunto e quello consigliato; le voci di inizio partita non prese spariscono
    expect(entry(leaf)!.textContent).toContain('Liv. 1/2')
    expect(entry(names.item('oran-berry'))).toBeFalsy()
    expect(entry(names.move('solar-beam'))!.textContent).toContain(`servirà Liv. ${UNION_MOVE_LEVEL}`)
    entry(leaf)!.click()
    await tick()
    expect(entry(leaf)).toBeFalsy()
    const band = names.item('muscle-band')
    expect(entry(band)!.textContent).toContain('0/2')
    entry(band)!.click()
    await tick()
    expect(entry(band)!.textContent).toContain('1/2')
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

  it('la mossa registra il livello, «−» lo abbassa, e l\'Unione dice quando le mosse bastano', async () => {
    await open()
    button('Fine').click(); await flushPromises()
    const leaf = names.move('razor-leaf')
    const beam = names.move('solar-beam')
    const union = names.union('razor-leaf+solar-beam')
    expect(entry(leaf)!.textContent).toContain(`Liv. 0/${UNION_MOVE_LEVEL}`)
    expect(entry(leaf)!.textContent).toContain(`Per l'Unione: Liv. ${UNION_MOVE_LEVEL}`)
    for (let i = 0; i < 3; i++) entry(leaf)!.click()
    await tick()
    expect(entry(leaf)!.textContent).toContain(`Liv. 3/${UNION_MOVE_LEVEL}`)
    ;(document.body.querySelector(`[aria-label="${leaf}: togli uno"]`) as HTMLButtonElement).click()
    await flushPromises()
    expect(entry(leaf)!.textContent).toContain(`Liv. 2/${UNION_MOVE_LEVEL}`)
    expect(entry(union)!.textContent).toContain(`${leaf} 2/${UNION_MOVE_LEVEL} · ${beam} 0/${UNION_MOVE_LEVEL}`)
    for (let i = 0; i < UNION_MOVE_LEVEL; i++) { entry(leaf)?.click(); entry(beam)?.click() }
    await tick()
    expect(entry(leaf)).toBeFalsy()
    expect(entry(union)!.textContent).toContain('Macchina di Bill')
    expect(entry(union)!.classList.contains('is-ready')).toBe(true)
  })

  it('si chiude con ×', async () => {
    await open()
    ;(document.body.querySelector('.bo__x') as HTMLButtonElement).click()
    await flushPromises()
    expect(document.body.querySelector('.overlay-float')).toBeNull()
  })
  it('quando tutto quello della fase è segnato passa da solo alla fase dopo', async () => {
    const box = await open()
    for (const k of ['razor-leaf', 'vine-whip']) { entry(names.move(k))!.click(); await tick() }
    expect(button('Inizio').getAttribute('aria-selected')).toBe('true')
    entry(names.item('oran-berry'))!.click()
    await tick(); await tick()
    expect(button('Metà').getAttribute('aria-selected')).toBe('true')
    expect(box.textContent).toContain('Inizio: tutto preso. Ora Metà.')
    expect(loadOverlayState(overlayStorageKey(build, 'KO')).phase).toBe(1)
  })

  it('una fase già completa scelta a mano resta aperta', async () => {
    localStorage.setItem(overlayStorageKey(build, 'KO'), JSON.stringify({ got: { 'move:razor-leaf': 1, 'move:vine-whip': 1, 'item:oran-berry': 1 }, phase: 0 }))
    await open()
    // all'apertura segue la partita: la prima fase è già fatta
    expect(button('Metà').getAttribute('aria-selected')).toBe('true')
    button('Inizio').click(); await tick(); await tick()
    expect(button('Inizio').getAttribute('aria-selected')).toBe('true')
  })

  it('nella pagina è trasparente e la trasparenza si regola e resta', async () => {
    const box = await open() as HTMLElement
    expect(box.getAttribute('style')).toContain(`--bo-alpha: ${OPACITY_DEFAULT}`)
    const range = box.querySelector('input[type="range"]') as HTMLInputElement
    range.value = '50'
    range.dispatchEvent(new Event('input'))
    await flushPromises()
    expect(box.getAttribute('style')).toContain('--bo-alpha: 0.5')
    expect(loadOpacity()).toBe(0.5)
  })

  it('«Fuori dalla pagina» senza finestre a parte lo dice e resta nella pagina', async () => {
    const spy = vi.spyOn(window, 'open').mockReturnValue(null)
    const box = await open()
    button('Fuori dalla pagina').click()
    await flushPromises()
    expect(spy).toHaveBeenCalled()
    expect(document.body.querySelector('.overlay-float')).toBeTruthy()
    expect(box.textContent).toContain('non apre finestre a parte')
    spy.mockRestore()
  })
  it('«Zona finita» passa alla fase dopo anche senza aver preso tutto', async () => {
    await open()
    button('Zona finita: passa a Metà').click(); await flushPromises()
    expect(button('Metà').getAttribute('aria-selected')).toBe('true')
    button('Zona finita: passa a Fine').click(); await flushPromises()
    expect(button('Fine').getAttribute('aria-selected')).toBe('true')
    expect(buttons().some(b => b.textContent?.includes('Zona finita'))).toBe(false)
    expect(loadOverlayState(overlayStorageKey(build, 'KO')).phase).toBe(2)
  })
})
