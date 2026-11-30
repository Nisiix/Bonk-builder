// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import PillButton from '../../src/ui/components/PillButton.vue'
import TypeChip from '../../src/ui/components/TypeChip.vue'
import ScoreBars from '../../src/ui/components/ScoreBars.vue'
import Contribution from '../../src/ui/components/Contribution.vue'
import StatSheet from '../../src/ui/components/StatSheet.vue'
import { fixtureData } from '../fixtures/game-data.fixture'
import { BAD, GOOD, INK, PAPER, PILL, SCREEN, SCREEN_INK, SURFACE, TYPE_COLORS, contrast } from '../../src/ui/palette'
import { TYPE_NAMES_IT } from '../../src/ui/typeNames'
import type { PkType } from '../../src/engine/types'

const css = readFileSync('src/ui/theme.css', 'utf8')
const rule = (sel: string) => css.match(new RegExp(`${sel.replace('.', '\\.')}\\s*\\{([^}]*)\\}`))?.[1] ?? ''
const resolve = (v: string) => {
  const m = v.match(/^var\((--[\w-]+)\)$/)
  return m ? css.match(new RegExp(`${m[1]}:\\s*([^;]+);`))![1].trim() : v
}
const ALL = Object.keys(TYPE_NAMES_IT) as PkType[]

describe('PillButton', () => {
  it('emette click', async () => {
    const w = mount(PillButton, { props: { color: 'red' }, slots: { default: 'Vai' } })
    await w.trigger('click')
    expect(w.emitted('click')).toHaveLength(1)
    expect(w.text()).toContain('Vai')
  })
  it('mostra icona e sotto-etichetta', () => {
    const w = mount(PillButton, { props: { color: 'green', icon: '★', sub: 'extra' }, slots: { default: 'Ok' } })
    expect(w.text()).toContain('★')
    expect(w.text()).toContain('extra')
    expect(w.classes()).toContain('pill-btn--primary')
  })
  it('i vecchi colori diventano i tre ruoli', () => {
    const role = (color: 'green' | 'purple' | 'yellow' | 'red') => mount(PillButton, { props: { color } }).classes()
    expect(role('green')).toContain('pill-btn--primary')
    expect(role('red')).toContain('pill-btn--primary')
    expect(role('purple')).toContain('pill-btn--secondary')
    expect(role('yellow')).toContain('pill-btn--quiet')
  })
  it('è alto almeno 48px (regola CSS)', () => {
    expect(rule('.pill-btn')).toMatch(/min-height:\s*48px/)
  })
  it('il CSS spedito usa le coppie della palette e il contrasto è >= 4.5', () => {
    for (const [name, { fill, text }] of Object.entries(PILL)) {
      const r = rule(`.pill-btn--${name}`)
      const bg = r.match(/background:\s*([^;]+);/)![1].trim()
      expect(resolve(bg)).toBe(fill)
      const fg = r.match(/(?:^|[;\s])color:\s*([^;]+);/)![1].trim()
      expect(resolve(fg)).toBe(text)
      expect(contrast(fill, text), name).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('contrasto', () => {
  it('testo --ink su pannelli e carta >= 4.5', () => {
    expect(contrast(INK, SURFACE)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(INK, PAPER)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(SCREEN_INK, SCREEN)).toBeGreaterThanOrEqual(4.5)
  })
  it('delta verde/rosso leggibili sui pannelli', () => {
    expect(contrast(GOOD, SURFACE)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(BAD, SURFACE)).toBeGreaterThanOrEqual(4.5)
  })
  it('i colori della palette sono gli stessi di theme.css', () => {
    for (const [v, hex] of [['--ink', INK], ['--paper', PAPER], ['--good', GOOD], ['--bad', BAD], ['--screen', SCREEN], ['--screen-ink', SCREEN_INK]]) {
      expect(resolve(`var(${v})`), v).toBe(hex)
    }
  })
})

describe('TypeChip', () => {
  it.each(ALL)('%s: nome italiano e testo leggibile', (t) => {
    const w = mount(TypeChip, { props: { type: t } })
    expect(w.text()).toBe(TYPE_NAMES_IT[t])
    expect(contrast(TYPE_COLORS[t].fill, TYPE_COLORS[t].text)).toBeGreaterThanOrEqual(4.5)
  })
  it('nomi italiani richiesti', () => {
    expect(TYPE_NAMES_IT.fire).toBe('Fuoco')
    expect(TYPE_NAMES_IT.bug).toBe('Coleottero')
    expect(TYPE_NAMES_IT.fairy).toBe('Folletto')
  })
  it('un colore distinto per ognuno dei 18 tipi', () => {
    expect(ALL).toHaveLength(18)
    expect(new Set(ALL.map(t => TYPE_COLORS[t].fill)).size).toBe(18)
  })
})

describe('ScoreBars', () => {
  it('il riempimento è un blocco (la larghezza % di uno span inline sarebbe ignorata)', () => {
    expect(rule('.score-bar__fill')).toMatch(/display:\s*block/)
  })
  const axes = { dps: 120, ehp: 900, clear: 3 }
  const cases: ['survival' | 'speed' | 'damage', string][] = [
    // solo DPS e resistenza (niente danno alle ondate della simulazione): KO evidenzia la resistenza, il peso più alto dei due
    ['survival', 'Resistenza'], ['speed', 'DPS sui boss'], ['damage', 'Resistenza'],
  ]
  it.each(cases)('obiettivo %s evidenzia %s', (objective, label) => {
    const w = mount(ScoreBars, { props: { axes, objective } })
    const bars = w.findAll('.score-bar')
    expect(bars.map(b => b.find('.score-bar__name').text())).toEqual(['DPS sui boss', 'Resistenza'])
    const main = w.findAll('.score-bar--main')
    expect(main).toHaveLength(1)
    expect(main[0].text()).toContain(label)
    expect(main[0].attributes('aria-current')).toBe('true')
  })
  it('larghezze tra 0 e 100%', () => {
    const w = mount(ScoreBars, { props: { axes, objective: 'damage' } })
    for (const f of w.findAll('.score-bar__fill')) {
      const p = parseFloat(f.attributes('style')!.match(/width:\s*([\d.]+)%/)![1])
      expect(p).toBeGreaterThanOrEqual(0)
      expect(p).toBeLessThanOrEqual(100)
    }
  })
})

describe('Contribution', () => {
  it('positivo verde con virgola', () => {
    const w = mount(Contribution, { props: { label: 'Oggetto', delta: 12.5 } })
    expect(w.classes()).toContain('contribution--pos')
    expect(w.text()).toContain('Oggetto')
    expect(w.text()).toContain('+12,5')
  })
  it('negativo rosso', () => {
    const w = mount(Contribution, { props: { label: 'x', delta: -3.25 } })
    expect(w.classes()).toContain('contribution--neg')
    expect(w.text()).toContain('−3,3')
  })
  it('il colore segue il valore arrotondato mostrato', () => {
    const w = mount(Contribution, { props: { label: 'x', delta: 0.04 } })
    expect(w.text()).toContain('0,0')
    expect(w.classes()).toContain('contribution--zero')
  })
  it('testo e tono espliciti', () => {
    const w = mount(Contribution, { props: { label: 'x', delta: 0, text: 'non valutato: boh', tone: 'na' } })
    expect(w.text()).toContain('non valutato: boh')
    expect(w.classes()).toContain('contribution--na')
  })
  it('zero neutro', () => {
    const w = mount(Contribution, { props: { label: 'x', delta: 0 } })
    expect(w.classes()).toContain('contribution--zero')
    expect(rule('.contribution--pos .contribution__delta')).toContain('var(--good)')
    expect(rule('.contribution--neg .contribution__delta')).toContain('var(--bad)')
  })
})

describe('StatSheet', () => {
  const build = { monKey: 'bulbasaur', level: 40, map: 'prato', moves: ['razor-leaf'], unions: [], items: {}, relics: [], vitamins: {} }
  const axes = { dps: 10, ehp: 200, clear: 30 }
  it('solo valori generali: DPS, resistenza e Poké Ball consigliate, niente risultati della simulazione', () => {
    const w = mount(StatSheet, { props: { build, data: fixtureData, objective: 'damage' as const, axes, balls: 14 } })
    expect(w.text()).toContain('Danni al secondo sui boss10')
    expect(w.text()).toContain('Resistenza (PS effettivi)200')
    expect(w.text()).toContain('Poké Ball da aprire (consigliate)14, una per strumento')
    for (const t of ['KO stimati', 'Danno alle ondate', 'Tempo di sopravvivenza', 'Durata della corsa', 'Partita completata', 'Poké Ball aperte', 'Livello raggiunto']) expect(w.text()).not.toContain(t)
  })
  it('senza il numero di Poké Ball non mostra la riga', () => {
    const w = mount(StatSheet, { props: { build, data: fixtureData, objective: 'speed' as const, axes } })
    expect(w.text()).not.toContain('Poké Ball da aprire')
  })
})

describe('BuildCards', () => {
  it('solo i nomi: niente «Nv.» né effetti degli strumenti', async () => {
    const { default: BuildCards } = await import('../../src/ui/components/BuildCards.vue')
    const { makeNames } = await import('../../src/ui/names')
    const build = { monKey: 'bulbasaur', level: 40, map: 'prato', moves: ['razor-leaf'], moveLevels: { 'razor-leaf': 3 }, unions: [], items: { 'oran-berry': 2 }, relics: [], vitamins: {} }
    const w = mount(BuildCards, { props: { build, data: fixtureData, names: makeNames(fixtureData) } })
    expect(w.text()).toContain('×2')
    expect(w.text()).not.toContain('Nv.')
    expect(w.text()).not.toContain('PS')
    expect(w.find('.info-card__desc').exists()).toBe(false)
  })
  it('Benedizioni: solo i nomi in italiano e il numero consigliato, Porygon col guadagno e la perdita', async () => {
    const { default: BuildCards } = await import('../../src/ui/components/BuildCards.vue')
    const { makeNames } = await import('../../src/ui/names')
    const build = { monKey: 'bulbasaur', level: 40, map: 'prato', moves: ['razor-leaf'], unions: [], items: {}, relics: [], vitamins: {}, blessings: [{ keys: { damage: 3.45, regen: 1.2 } }] }
    const blessings = {
      order: ['damage', 'critChance', 'regen'], count: 21, sources: [{ source: 'altare' as const, count: 15 }], phases: [],
      porygon: { gain: 'damage', losses: ['xpGain', 'duration'], count: 3 }, unmodeled: [],
    }
    const w = mount(BuildCards, { props: { build, data: fixtureData, names: makeNames(fixtureData), blessings } })
    const sec = w.findAll('.build-section').find(x => x.text().startsWith('Benedizioni'))!
    expect(sec).toBeDefined()
    const text = sec.text()
    expect(text).toContain('Danno')
    expect(text).toContain('Probabilità di brutto colpo')
    expect(text).toContain('Rigenerazione')
    expect(text).toContain('Porygon: Danno (accetta: Esperienza o Durata)')
    expect(text).toContain('21')
    // nessun altro numero (effetti, rarità, livelli)
    expect(text.replace('21', '').match(/\d/)).toBeNull()
    expect(text).not.toContain('%')
    expect(text).not.toContain('Nv.')
    // senza consiglio (build salvata): i nomi dalle benedizioni della build, nessun numero
    const w2 = mount(BuildCards, { props: { build, data: fixtureData, names: makeNames(fixtureData) } })
    const t2 = w2.findAll('.build-section').find(x => x.text().startsWith('Benedizioni'))!.text()
    expect(t2).toContain('Danno')
    expect(t2.match(/\d/)).toBeNull()
  })
  it('Benedizioni per elemento, solo degli elementi da prendere; gli elementi anche in «Cosa prendere in mappa»', async () => {
    const { default: BuildCards } = await import('../../src/ui/components/BuildCards.vue')
    const { makeNames } = await import('../../src/ui/names')
    const build = { monKey: 'bulbasaur', level: 40, map: 'prato', moves: ['razor-leaf'], unions: [], items: {}, relics: [], vitamins: {} }
    const blessings = {
      order: ['damage', 'regen'], count: 9, sources: [{ source: 'altare' as const, count: 6 }, { source: 'dojo' as const, count: 3 }], phases: [], porygon: null, unmodeled: [],
      elements: [
        { source: 'altare' as const, take: true, keys: ['damage', 'regen'] },
        { source: 'snorlax' as const, take: false, keys: [] },
        { source: 'dojo' as const, take: true, keys: ['damage'] },
        { source: 'porygon' as const, take: false, keys: [] },
      ],
    }
    const w = mount(BuildCards, { props: { build, data: fixtureData, names: makeNames(fixtureData), blessings } })
    const sec = w.findAll('.build-section').find(x => x.text().startsWith('Benedizioni'))!
    expect(sec.findAll('.info-card').map(c => c.text())).toEqual(['Altari Unown: Danno, Rigenerazione', 'Dojo: scegli Danno'])
    expect(sec.text()).not.toContain('Snorlax')
    const map = w.findAll('.build-section').find(x => x.text().startsWith('Cosa prendere in mappa'))!
    expect(map.find('.map-advice__box--take').text()).toContain('Altari Unown')
    expect(map.find('.map-advice__box--take').text()).toContain('Dojo')
    expect(map.find('.map-advice__box--skip').text()).toContain('Snorlax')
    expect(map.find('.map-advice__box--skip').text()).toContain('Altare di Porygon')
    // nessuno da prendere (Speedrun): la nota, tutti da evitare
    const none = { ...blessings, count: 0, sources: [], order: [], elements: blessings.elements.map(e => ({ ...e, take: false, keys: [] })) }
    const w2 = mount(BuildCards, { props: { build, data: fixtureData, names: makeNames(fixtureData), blessings: none } })
    expect(w2.findAll('.build-section').find(x => x.text().startsWith('Benedizioni'))!.text()).toContain('Nessuna: in questa modalità non valgono il tempo.')
    expect(w2.find('.map-advice__box--take').exists()).toBe(false)
  })
  it('Cosa prendere in mappa: da prendere (verde) e da evitare (rossa), solo nomi, anche dalla build salvata', async () => {
    const { default: BuildCards } = await import('../../src/ui/components/BuildCards.vue')
    const { makeNames } = await import('../../src/ui/names')
    const build = {
      monKey: 'bulbasaur', level: 40, map: 'prato', moves: ['razor-leaf'], unions: [], items: { 'muscle-band': 1 }, relics: [], vitamins: {},
      mapPicks: [{ ditto: ['muscle-band'], gengar: 1, fossil: 'dome' as const, dome: { damage: 0.4 } }],
    }
    const mapAdvice = {
      choices: [
        { key: 'ditto' as const, verdict: 'si' as const, items: ['muscle-band'], zones: [1] },
        { key: 'gengar' as const, verdict: 'si' as const, zones: [1] },
        { key: 'fossile' as const, verdict: 'si' as const, option: 'dome' as const, zones: [1] },
        { key: 'altare-maledetto' as const, verdict: 'non-valutato' as const },
        { key: 'altare-potere' as const, verdict: 'non-valutato' as const },
        { key: 'gabbia' as const, verdict: 'no' as const },
      ],
      unmodeled: [],
    }
    const w = mount(BuildCards, { props: { build, data: fixtureData, names: makeNames(fixtureData), mapAdvice } })
    const sec = w.findAll('.build-section').find(x => x.text().startsWith('Cosa prendere in mappa'))!
    expect(sec).toBeDefined()
    const text = sec.text()
    const take = sec.find('.map-advice__box--take').text(), skip = sec.find('.map-advice__box--skip').text()
    expect(take).toContain('Da prendere')
    expect(take).toContain('Ditto: copia Cinta Fuerte')
    expect(take).toContain('Altare di Gengar in zona 1')
    expect(take).toContain('Rovine del Fossile: Fossile Domo in zona 1')
    expect(skip).toContain('Da evitare')
    expect(skip).toContain('Gabbia')
    expect(skip).not.toContain('Gengar')
    expect(text).toContain('Non valutati: Altare maledetto')
    expect(text).not.toContain('%')
    expect(text).not.toContain('Nv.')
    // build salvata senza consiglio: solo gli elementi presi
    const w2 = mount(BuildCards, { props: { build, data: fixtureData, names: makeNames(fixtureData) } })
    const t2 = w2.findAll('.build-section').find(x => x.text().startsWith('Cosa prendere in mappa'))!.text()
    expect(t2).toContain('Ditto: copia')
    expect(t2).toContain('Altare di Gengar')
    expect(t2).not.toContain('Non valutati')
    expect(w2.find('.map-advice__box--skip').exists()).toBe(false)
  })
})
