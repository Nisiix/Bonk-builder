// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import MapSelect from '../../src/ui/components/MapSelect.vue'
import { makeNames } from '../../src/ui/names'
import { mapImage } from '../../src/ui/mapImages'
import { fixtureData } from '../fixtures/game-data.fixture'

// la fixture ha una sola mappa: ne aggiungo una seconda per provare la navigazione
const maps = [...fixtureData.maps!, { ...fixtureData.maps![0]!, key: 'altra', name: 'Altra mappa', types: ['water' as const] }]
const names = makeNames(fixtureData)
const mk = (modelValue: string | null, allowNone = false) =>
  mount(MapSelect, { props: { modelValue, maps, names, allowNone }, attachTo: document.body })

describe('MapSelect', () => {
  it('mostra la mappa scelta con nome e tipi; la lista è chiusa', () => {
    const w = mk(maps[0]!.key)
    const btn = w.find('.map-select__button')
    expect(btn.text()).toContain(names.map(maps[0]!.key))
    expect(btn.findAll('.type-chip')).toHaveLength(maps[0]!.types.length)
    expect(btn.attributes('aria-expanded')).toBe('false')
    expect(w.find('[role="listbox"]').isVisible()).toBe(false)
    w.unmount()
  })

  it('al clic apre la lista con un\'opzione per mappa (più "Nessuna mappa") e sceglie al clic', async () => {
    const w = mk(maps[0]!.key, true)
    await w.find('.map-select__button').trigger('click')
    const opts = w.findAll('[role="option"]')
    expect(opts).toHaveLength(maps.length + 1)
    expect(opts[0]!.attributes('aria-selected')).toBe('true')
    expect(opts.at(-1)!.text()).toContain('Nessuna mappa')
    await opts.at(-1)!.trigger('click')
    expect(w.emitted('update:modelValue')).toEqual([[null]])
    expect(w.find('[role="listbox"]').isVisible()).toBe(false)
    w.unmount()
  })

  it('tastiera: frecce, Invio sceglie, Esc chiude senza scegliere', async () => {
    const w = mk(maps[0]!.key)
    await w.find('.map-select__button').trigger('keydown', { key: 'ArrowDown' })
    const list = w.find('[role="listbox"]')
    expect(list.isVisible()).toBe(true)
    await list.trigger('keydown', { key: 'ArrowDown' })
    expect(list.attributes('aria-activedescendant')).toBe(w.findAll('[role="option"]')[1]!.attributes('id'))
    await list.trigger('keydown', { key: 'Enter' })
    expect(w.emitted('update:modelValue')).toEqual([[maps[1]!.key]])
    await w.find('.map-select__button').trigger('click')
    await w.find('[role="listbox"]').trigger('keydown', { key: 'Escape' })
    expect(w.find('[role="listbox"]').isVisible()).toBe(false)
    expect(w.emitted('update:modelValue')).toHaveLength(1)
    w.unmount()
  })

  it('anteprima: immagine del gioco se presente in locale, altrimenti riquadro con i colori dei tipi', () => {
    const w = mk(maps[0]!.key)
    const thumb = w.find('.map-select__button .map-select__thumb')
    expect(thumb.attributes('style')).toContain('linear-gradient')
    expect(thumb.find('img').exists()).toBe(mapImage(maps[0]!.key) !== undefined)
    w.unmount()
  })
})
