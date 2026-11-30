// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import App from '../../src/App.vue'
import PillButton from '../../src/ui/components/PillButton.vue'
import { ENDGAME_LEVEL, STORAGE_KEY, browserStorage, createStore, directRunner } from '../../src/store'
import type { Runner, StorageLike } from '../../src/store'
import { createWorkerRunner } from '../../src/workerRunner'
import type { WorkerLike } from '../../src/workerRunner'
import { gameData, isFixtureData, parseGameData } from '../../src/data'
import { formatDayMonth, isStale } from '../../src/ui/dates'
import { optimize } from '../../src/engine/optimizer'
import type { OptimizeRequest, OptimizeResult } from '../../src/engine/optimizer'
import { handleMessage } from '../../src/engine/optimizer.worker'
import type { WorkerRequest, WorkerResponse, WorkerState } from '../../src/engine/optimizer.worker'
import type { Build, GameData } from '../../src/engine/types'
import { farmFixture, fixtureData } from '../fixtures/game-data.fixture'
import { parseRankings, rankingStatus } from '../../src/rankings'
import type { RankingStatus, Rankings } from '../../src/rankings'

const FOOTER = 'Strumento non ufficiale, non affiliato a PokéBonk né a Nintendo / The Pokémon Company / Game Freak. Dati di gioco © Charcher. Pokémon © Nintendo.'
const DAY = 86_400_000
const extracted = Date.parse(fixtureData.extractedAt)

function memoryStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return { map, getItem: k => map.get(k) ?? null, setItem: (k, v) => { map.set(k, v) } }
}
const throwingStorage: StorageLike = {
  getItem: () => { throw new Error('SecurityError') },
  setItem: () => { throw new Error('QuotaExceededError') },
}

interface Setup { data?: GameData; runner?: Runner; storage?: StorageLike | null; isFixture?: boolean; now?: Date; rankings?: Rankings | null; rankingStatus?: RankingStatus | null }
function setup(o: Setup = {}) {
  const data = o.data ?? fixtureData
  const store = createStore({ data, runner: o.runner ?? directRunner(data), storage: o.storage === undefined ? memoryStorage() : o.storage })
  const wrapper = mount(App, {
    props: { boot: { ok: true as const, data, store, isFixture: o.isFixture ?? false, now: o.now ?? new Date(extracted + DAY), rankings: o.rankings ?? null, rankingStatus: o.rankingStatus ?? null } },
  })
  return { store, wrapper }
}

const byText = (w: VueWrapper, sel: string, text: string) => {
  const el = w.findAll(sel).find(e => e.text().includes(text))
  if (!el) throw new Error(`nessun ${sel} con testo "${text}"`)
  return el
}

function deferredRunner(data: GameData) {
  const pending: (() => void)[] = []
  const runner: Runner = req => new Promise(resolve => pending.push(() => resolve(optimize(data, req))))
  return { runner, release: () => pending.splice(0).forEach(f => f()) }
}

async function toPlan(w: VueWrapper) {
  await byText(w, '.mon-pick', 'Bulbasaur').trigger('click')
  await byText(w, 'button', 'KO').trigger('click')
  await byText(w, 'button', 'Calcola').trigger('click')
  await flushPromises()
}

const advisorBuild: Build = {
  monKey: 'bulbasaur', level: 40, moves: ['tackle', 'razor-leaf'], unions: [], items: { 'oran-berry': 1 }, relics: [], vitamins: {},
}

describe('flusso principale', () => {
  it('scelta Pokémon → modalità → risultato con almeno 3 passi', async () => {
    const { wrapper: w, store } = setup()
    expect(w.text()).toContain('Bonk builder')
    expect(w.text()).toContain('strumento non ufficiale per PokéBonk')
    await toPlan(w)
    expect(store.state.screen).toBe('plan')
    const steps = w.findAll('.plan-step')
    expect(steps.length).toBeGreaterThanOrEqual(3)
    expect(steps[0].text()).toMatch(/^1\./)
    expect(w.text()).toContain('Mossa: ')
    // ogni passo ha il suo "perché"
    for (const s of steps) expect(s.find('.plan-step__why').text().length).toBeGreaterThan(0)
    // i 3 contributi principali in evidenza
    expect(w.findAll('.top-contributions .contribution')).toHaveLength(3)
    expect(w.find('.score-bars').exists()).toBe(true)
  }, 30000)

  it('i passi usano etichette italiane (Unione, Strumento, Reliquia, Vitamina)', async () => {
    const { wrapper: w, store } = setup()
    const r = optimize(fixtureData, { monKey: 'bulbasaur', objective: 'damage', level: 40, fourthSlot: false })
    store.state.monKey = 'bulbasaur'
    store.state.planObjective = 'damage'
    store.state.lastResult = {
      ...r,
      steps: [
        { order: 1, kind: 'move', key: 'razor-leaf', why: 'w1' },
        { order: 2, kind: 'union', key: 'razor-leaf+solar-beam', why: 'w2' },
        { order: 3, kind: 'item', key: 'oran-berry', why: 'w3' },
        { order: 4, kind: 'relic', key: 'lucky-coin', why: 'w4' },
        { order: 5, kind: 'vitamin', key: 'protein', why: 'w5' },
      ],
    }
    store.go('plan')
    await flushPromises()
    const t = w.findAll('.plan-step').map(s => s.text())
    expect(t[0]).toContain('1. Mossa: Foglielama')
    expect(t[1]).toContain('Unione: Foglielama + Rayo Solar ·ES → Raggio Floreale')
    expect(t[2]).toContain('Strumento: Bacca Arancia')
    expect(t[3]).toContain('Reliquia: Moneda Suerte ·ES')
    expect(t[4]).toContain('Vitamina: Proteina')
    expect(t[4]).toContain('w5')
  })

  it('ricerca nella scelta del Pokémon, con card e senza filtro per tipo', async () => {
    const { wrapper: w } = setup()
    expect(w.find('.type-filter').exists()).toBe(false)
    expect(w.findAll('.mon-pick')).toHaveLength(fixtureData.mons.length)
    const card = byText(w, '.mon-pick', 'Machop')
    expect(card.text()).toContain('Lotta')
    await w.find('.pick-mon input').setValue('squir')
    expect(w.findAll('.mon-pick').map(r => r.text())).toEqual([expect.stringContaining('Squirtle')])
    // i nomi dei Pokémon sono nomi propri: mai il marcatore ·ES
    expect(w.findAll('.mon-card__name').map(n => n.text()).join(' ')).not.toContain('·ES')
  })

  it('la difficoltà scelta passa alla richiesta, al piano e al salvataggio', async () => {
    const seen: OptimizeRequest[] = []
    const runner: Runner = async req => { seen.push(req); return optimize(fixtureData, req) }
    const storage = memoryStorage()
    const { wrapper: w, store } = setup({ runner, storage })
    await byText(w, '.mon-pick', 'Bulbasaur').trigger('click')
    const group = w.find('[aria-label="Difficoltà"]')
    expect(group.findAll('button').map(b => b.text())).toEqual(['✓ Normale', 'Difficile', 'Incubo'])
    await byText(w, '.segmented__btn', 'Difficile').trigger('click')
    expect(group.find('[aria-pressed="true"]').text()).toBe('✓ Difficile')
    await byText(w, 'button', 'Calcola').trigger('click')
    await flushPromises()
    expect(seen).toEqual([expect.objectContaining({ monKey: 'bulbasaur', difficulty: 1 })])
    expect(store.state.lastResult?.build.difficulty).toBe(1)
    expect(w.find('.plan-context').text()).toContain('Difficoltà: Difficile')
    expect(JSON.parse(storage.map.get(STORAGE_KEY)!).difficulty).toBe(1)
    expect(createStore({ data: fixtureData, runner: directRunner(fixtureData), storage }).state.difficulty).toBe(1)
    // Sopravvivenza: selettore disattivato con la nota, e la richiesta non porta il livello
    store.go('pickMode')
    await flushPromises()
    await byText(w, '.choice-card', 'Sopravvivenza').trigger('click')
    const fixed = w.find('[aria-label="Difficoltà"]')
    expect(fixed.findAll('button').every(b => b.attributes('disabled') !== undefined)).toBe(true)
    expect(fixed.find('[aria-pressed="true"]').text()).toBe('✓ Normale')
    expect(w.text()).toContain('La Sopravvivenza si gioca sempre a difficoltà Normale.')
    await byText(w, 'button', 'Calcola').trigger('click')
    await flushPromises()
    expect(seen.at(-1)).toEqual(expect.objectContaining({ objective: 'survival' }))
    expect(seen.at(-1)!.difficulty).toBeUndefined()
    // un livello che non esiste nei dati si scarta
    storage.setItem(STORAGE_KEY, JSON.stringify({ difficulty: 9 }))
    expect(createStore({ data: fixtureData, runner: directRunner(fixtureData), storage }).state.difficulty).toBe(0)
  }, 30000)

  it('modalità e mappa passano alla richiesta; niente livello: build di fine partita con Laboratorio al massimo', async () => {
    const seen: unknown[] = []
    // Speedrun col farm: dati in cui una corsa arriva alla vittoria (vedi farmFixture)
    const farm = farmFixture()
    const runner: Runner = async req => { seen.push(req); return optimize(farm, req) }
    const { wrapper: w } = setup({ runner })
    await byText(w, '.mon-pick', 'Bulbasaur').trigger('click')
    expect(w.find('input[type="number"]').exists()).toBe(false)
    expect(w.text()).not.toContain('Livello')
    expect(w.text()).not.toContain('4° slot')
    expect(w.find('.mon-card__stats').exists()).toBe(true)
    await byText(w, '.choice-card', 'Speedrun').trigger('click')
    expect(w.find('.map-select__button').text()).toContain(fixtureData.maps![0].name)
    await byText(w, 'button', 'Calcola').trigger('click')
    await flushPromises()
    expect(seen).toEqual([{ monKey: 'bulbasaur', objective: 'speed', level: ENDGAME_LEVEL, fourthSlot: true, labMax: true, levelFromRun: true, map: fixtureData.maps![0].key }])
    expect(w.text()).toContain(`Mappa: ${fixtureData.maps![0].name}`)
    expect(w.findAll('.build-section').length).toBeGreaterThan(0)
    // «La build» aperta; subito dopo le fasi della build, chiuse come le altre sezioni, con le etichette e la spiegazione
    const build = w.findAll('.panel').find(p => p.find('.panel__title').exists() && p.find('.panel__title').text() === 'La build')!
    expect(build.element.nextElementSibling?.querySelector(':scope > summary')?.textContent).toBe('Fasi della partita')
    const sections = w.findAll('details.panel')
    expect(sections.map(d => d.find('summary').text())).toEqual(expect.arrayContaining(['Fasi della partita', 'Cosa fare in mappa', 'Cosa pesa nel punteggio']))
    expect(sections.every(d => d.attributes('open') === undefined)).toBe(true)
    expect(w.findAll('.panel__title').map(t => t.text())).not.toContain('Statistiche')
    for (const label of ['Inizio partita', 'Metà partita', 'Fine partita (build finale)']) expect(w.findAll('.tag').some(t => t.text() === label)).toBe(true)
    // la spiegazione delle fasi si apre dal pulsante di aiuto in alto nella sezione, non da una sottosezione
    const phasesPanel = sections.find(d => d.find('summary').text() === 'Fasi della partita')!
    expect(phasesPanel.find('.phases__top .phases__help[aria-label="Che cosa sono le fasi"]').exists()).toBe(true)
    expect(phasesPanel.find('details.more').exists()).toBe(false)
    // le fusioni liberano slot: le mosse imparate possono essere più di 4 (4 slot occupati al massimo)
    const res = optimize(farm, seen[0] as Parameters<typeof optimize>[1])
    expect(res.build.moves.length - res.build.unions.length).toBeLessThanOrEqual(4)
    expect(w.findAll('.plan-step').filter(s => s.text().includes('Mossa:'))).toHaveLength(res.build.moves.length)
  }, 30000)

  it('KO: sezione «Benedizioni» nella build e nelle fasi, solo nomi e numero; resta dopo il ricaricamento', async () => {
    const storage = memoryStorage()
    const { wrapper: w } = setup({ storage })
    await byText(w, '.mon-pick', 'Bulbasaur').trigger('click')
    await byText(w, '.choice-card', 'KO').trigger('click')
    await byText(w, 'button', 'Calcola').trigger('click')
    await flushPromises()
    const sec = w.findAll('.build-section').find(x => x.text().startsWith('Benedizioni'))
    expect(sec).toBeDefined()
    expect(sec!.text()).toMatch(/Da prendere nella partita: \d+ \(altari Unown, Snorlax, Dojo\)\./)
    expect(sec!.text()).not.toContain('Nv.')
    expect(sec!.text()).not.toContain('%')
    // nelle fasi: la riga Benedizioni con i nomi
    const phaseCards = w.findAll('.info-card').filter(c => c.find('.info-card__name').text() === 'Benedizioni')
    expect(phaseCards.length).toBe(3)
    for (const c of phaseCards) expect(c.text()).not.toContain('Nv.')
    const again = setup({ storage })
    await flushPromises()
    expect(again.store.state.lastResult?.blessings?.count).toBeGreaterThan(0)
    expect(again.store.state.lastResult?.phases[0]?.blessings?.keys.length).toBeGreaterThan(0)
    // elementi della mappa: sezione con solo nomi, consiglio e scelte della build restano dopo il ricaricamento
    const map = w.findAll('.build-section').find(x => x.text().startsWith('Cosa prendere in mappa'))
    expect(map).toBeDefined()
    expect(map!.text()).not.toContain('Nv.')
    expect(map!.text()).not.toContain('%')
    expect(again.store.state.lastResult?.mapAdvice?.choices.length).toBeGreaterThan(0)
    const saved = JSON.parse(storage.map.get(STORAGE_KEY)!)
    expect(again.store.state.lastResult?.build.mapPicks).toEqual(saved.lastResult.build.mapPicks)
    expect(again.store.state.lastResult?.mapAdvice).toEqual(saved.lastResult.mapAdvice)
  }, 30000)

  it('"Nessuna mappa" toglie la mappa dalla richiesta', async () => {
    const seen: { map?: string }[] = []
    const runner: Runner = async req => { seen.push(req); return optimize(fixtureData, req) }
    const { wrapper: w } = setup({ runner })
    await byText(w, '.mon-pick', 'Bulbasaur').trigger('click')
    await w.find('.map-select__button').trigger('click')
    await byText(w, '.map-select__option', 'Nessuna mappa').trigger('click')
    expect(w.find('.map-select__button').text()).toContain('Nessuna mappa')
    await byText(w, 'button', 'Calcola').trigger('click')
    await flushPromises()
    expect(seen[0]!.map).toBeUndefined()
    expect(w.text()).toContain('Nessuna mappa (nemico neutro)')
  })

  it('durante il calcolo il bottone mostra "Calcolo…" ed è disabilitato', async () => {
    const d = deferredRunner(fixtureData)
    const { wrapper: w, store } = setup({ runner: d.runner })
    await byText(w, '.mon-pick', 'Bulbasaur').trigger('click')
    await byText(w, 'button', 'Calcola').trigger('click')
    const btn = byText(w, 'button', 'Calcolo…')
    expect(btn.attributes('disabled')).toBeDefined()
    expect(store.state.computing).toBe(true)
    // un secondo clic non avvia un altro calcolo
    await btn.trigger('click')
    d.release()
    await flushPromises()
    expect(store.state.computing).toBe(false)
    expect(store.state.screen).toBe('plan')
  }, 30000)

  it('un errore del calcolo è mostrato in italiano e la UI resta usabile', async () => {
    const runner: Runner = async () => { throw new Error('boom') }
    const { wrapper: w, store } = setup({ runner })
    await byText(w, '.mon-pick', 'Bulbasaur').trigger('click')
    await byText(w, 'button', 'Calcola').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('Errore nel calcolo: boom')
    expect(store.state.computing).toBe(false)
    expect(byText(w, 'button', 'Calcola').attributes('disabled')).toBeUndefined()
  })
})

describe('risultato', () => {
  const base = optimize(fixtureData, { monKey: 'bulbasaur', objective: 'damage', level: 40, fourthSlot: false })
  const withScore = (patch: Partial<OptimizeResult['score']>): OptimizeResult => ({ ...base, score: { ...base.score, ...patch } })
  async function showPlan(result: OptimizeResult) {
    const s = setup()
    s.store.state.monKey = 'bulbasaur'
    s.store.state.lastResult = result
    s.store.state.planObjective = 'damage'
    s.store.go('plan')
    await flushPromises()
    return s
  }

  it('la nota di stima: le fusioni usano la formula del gioco, nessuna nota sulle Unioni né sull\'armatura', async () => {
    const withUnion = { ...base.build, unions: [['razor-leaf', 'solar-beam']] as [string, string][] }
    const t = (await showPlan({ ...withScore({ estimated: true }), build: withUnion })).wrapper.findAll('.note').map(n => n.text()).join(' ')
    expect(t).not.toContain('Danno delle Unioni stimato')
    expect(t).not.toContain('armatura')
    expect(t).toContain('Punteggio stimato')
    expect((await showPlan(withScore({ estimated: false }))).wrapper.text()).not.toMatch(/stimat[oa]:/)
  })

  it('i candidati non valutati scartati dal piano sono elencati, non ignorati', async () => {
    const { wrapper: w } = await showPlan({
      ...base,
      excluded: [
        { source: 'rage-candy-bar', reason: 'dipende dai PS bassi' },
        { source: 'lucky-coin', reason: 'passiva della reliquia non modellata' },
        { source: 'lucky-coin', reason: 'altro motivo' },
      ],
    })
    const t = w.find('.excluded').text()
    expect(t).toContain('Esclusi perché non valutabili (2)')
    expect(t).toContain('Caramelo Furia ·ES (dipende dai PS bassi)')
    expect(t).toContain('Moneda Suerte ·ES (passiva della reliquia non modellata; altro motivo)')
    expect((await showPlan({ ...base, excluded: [] })).wrapper.find('.excluded').exists()).toBe(false)
  })

  it('un contributo da effetto con costante provvisoria è marcato "(stima)"', async () => {
    const { wrapper: w } = await showPlan(withScore({
      contributions: [{ source: 'rage-candy-bar', label: 'Strumento: Caramelo Furia', delta: Math.log(1.1) }],
      unmodeled: [],
      estimatedSources: ['rage-candy-bar'],
    }))
    expect(w.find('.top-contributions').text()).toContain('+10% punteggio KO (stima)')
  })

  it('ogni effetto non valutato è elencato come "<nome> (<motivo>)"', async () => {
    const { wrapper: w } = await showPlan(withScore({
      unmodeled: [
        { source: 'rage-candy-bar', reason: 'effetto condizionale' },
        { source: 'torrent-shell', reason: 'effetto periodico' },
        { source: 'razor-leaf+solar-beam', reason: 'bonus dell\'Unione non valutato' },
      ],
    }))
    const t = w.find('.unmodeled').text()
    expect(t).toContain('⚠')
    expect(t).toContain('Caramelo Furia ·ES (effetto condizionale)')
    expect(t).toContain('Guscio Torrente ·ES (effetto periodico)')
    expect(t).toContain('Foglielama + Rayo Solar ·ES (bonus dell\'Unione non valutato)')
  })

  it('le alternative sono chiuse e "Consigliere" copia la build', async () => {
    const { wrapper: w, store } = await showPlan(base)
    expect(base.alternatives.length).toBeGreaterThan(0)
    const details = w.find('details.alternatives')
    expect(details.exists()).toBe(true)
    expect(details.attributes('open')).toBeUndefined()
    await byText(w, 'button', 'Consigliere').trigger('click')
    expect(store.state.currentBuild).toEqual(base.build)
    expect(store.state.currentBuild).not.toBe(base.build)
    expect(store.state.screen).toBe('advisor')
  })

  it('i contributi sono in parole semplici: percentuale del punteggio dell\'obiettivo', async () => {
    const { wrapper: w } = await showPlan(withScore({
      contributions: [
        { source: 'scope-lens', label: 'Strumento: Lente Mirino', delta: Math.log(1.18) },
        { source: 'muscle-band', label: 'Strumento: Cinta Fuerte', delta: Math.log(1.05) },
        { source: 'oran-berry', label: 'Strumento: Bacca Arancia', delta: Math.log(0.85) },
      ],
      unmodeled: [],
    }))
    const rows = w.findAll('.top-contributions .contribution')
    expect(rows[0].text()).toContain('+18% punteggio KO')
    expect(rows[0].classes()).toContain('contribution--pos')
    expect(rows[1].text()).toContain('+5,0% punteggio KO')
    expect(rows[2].text()).toContain('−15% punteggio KO')
    expect(rows[2].classes()).toContain('contribution--neg')
    expect(w.text()).not.toContain('Variazione del punteggio togliendo')
  })

  it('un contributo nullo ma non modellato è "non valutato", mai +0', async () => {
    const { wrapper: w } = await showPlan(withScore({
      contributions: [
        { source: 'rage-candy-bar', label: 'Strumento: Caramelo Furia', delta: 0 },
        { source: 'ancient-amber', label: 'Reliquia: Ámbar Antiguo', delta: Math.log(1.02) },
      ],
      unmodeled: [
        { source: 'rage-candy-bar', reason: 'effetto condizionale' },
        { source: 'ancient-amber', reason: 'passiva non modellata' },
      ],
    }))
    const rows = w.findAll('.top-contributions .contribution')
    expect(rows[0].text()).toContain('non valutato: effetto condizionale')
    expect(rows[0].text()).not.toMatch(/\+0/)
    expect(rows[0].classes()).toContain('contribution--na')
    expect(rows[1].text()).toContain('+2,0% punteggio KO · parte non valutata')
  })

  it('il totale è presentato come indice in scala logaritmica', async () => {
    const t = (await showPlan(base)).wrapper.find('.score-total').text()
    expect(t).toContain('Scala logaritmica')
  })

  it('le alternative mostrano lo scarto dal piano, gli effetti non valutati e la stima', async () => {
    const alt = base.alternatives[0]
    const { wrapper: w } = await showPlan({
      ...base,
      alternatives: [{
        build: alt.build,
        score: { ...alt.score, total: base.score.total - Math.log(1.25), estimated: true, unmodeled: [{ source: 'a', reason: 'x' }, { source: 'b', reason: 'y' }] },
      }],
    })
    const t = w.find('details.alternatives').text()
    expect(t).toContain('−20% rispetto al piano')
    expect(t).toContain('2 effetti non valutati')
    expect(t).toContain('stima')
  })

  it('un piano senza il suo obiettivo non viene etichettato con l\'obiettivo attuale', async () => {
    const s = setup()
    s.store.state.monKey = 'bulbasaur'
    s.store.state.objective = 'survival'
    s.store.state.lastResult = base
    s.store.go('plan')
    await flushPromises()
    expect(s.wrapper.text()).not.toContain('Sopravvivenza')
    expect(s.wrapper.findAll('.plan-step')).toHaveLength(0)
    expect(s.wrapper.text()).toContain('Nessun piano')
  })

  it('le etichette delle vitamine nei contributi non mostrano la chiave della statistica', async () => {
    const { wrapper: w } = await showPlan(withScore({
      contributions: [{ source: 'vitamin:protein', label: 'Vitamina: protein', delta: 5 }, ...base.score.contributions],
    }))
    expect(w.find('.top-contributions').text()).toContain('Vitamina: Proteina')
    expect(w.text()).not.toContain('Vitamina: protein')
  })
})

describe('consigliere', () => {
  async function advisor(build: Build = advisorBuild) {
    const s = setup()
    s.store.state.objective = 'damage'
    s.store.state.currentBuild = structuredClone(build)
    s.store.go('advisor')
    await flushPromises()
    return s
  }

  it('niente «Carte offerte»; «Indietro» torna alla build del Pokémon', async () => {
    const { wrapper: w, store } = await advisor()
    expect(w.text()).toContain('Build attuale')
    expect(w.text()).not.toContain('Carte offerte')
    expect(w.find('.offer-slot__add').exists()).toBe(false)
    expect(w.find('.advisor__back').exists()).toBe(false)
    store.state.lastResult = optimize(fixtureData, { monKey: 'bulbasaur', objective: 'damage', level: 20, fourthSlot: false, beamWidth: 8, profile: 'fast' })
    await flushPromises()
    await byText(w, '.advisor__back', 'Indietro alla build di Bulbasaur').trigger('click')
    expect(store.state.screen).toBe('plan')
  })

  it('la build attuale si modifica togliendo mosse (e le loro Unioni), strumenti e Reliquie', async () => {
    const { wrapper: w, store } = await advisor({
      ...advisorBuild, moves: ['razor-leaf', 'solar-beam'], unions: [['razor-leaf', 'solar-beam']], relics: ['lucky-coin'],
    })
    await w.find('button[aria-label="Rimuovi Foglielama"]').trigger('click')
    expect(store.state.currentBuild!.moves).toEqual(['solar-beam'])
    expect(store.state.currentBuild!.unions).toEqual([])
    await w.find('button[aria-label="Rimuovi Bacca Arancia"]').trigger('click')
    expect(store.state.currentBuild!.items).toEqual({})
    await w.find('button[aria-label="Rimuovi Moneda Suerte ·ES"]').trigger('click')
    expect(store.state.currentBuild!.relics).toEqual([])
  })

  it('senza build attuale propone di calcolare un piano', async () => {
    const { wrapper: w, store } = setup()
    store.go('advisor')
    await flushPromises()
    expect(w.text()).toContain('Nessuna build attuale')
    expect(w.findAll('.offer-slot__add')).toHaveLength(0)
  })
})

describe('dati e info', () => {
  it('con extractedAt più vecchio di 14 giorni compare il banner', async () => {
    const old = setup({ now: new Date(extracted + 15 * DAY) }).wrapper
    expect(old.find('.stale-banner').text()).toBe('Dati forse superati: rilancia npm run extract')
    expect(old.find('.stale-banner code').text()).toBe('npm run extract')
    expect(setup({ now: new Date(extracted + 13 * DAY) }).wrapper.find('.stale-banner').exists()).toBe(false)
  })

  it('isStale e formatDayMonth sono deterministici', () => {
    expect(isStale('2026-11-01T00:00:00Z', new Date('2026-11-15T00:00:00Z'))).toBe(false)
    expect(isStale('2026-11-01T00:00:00Z', new Date('2026-11-15T00:00:01Z'))).toBe(true)
    expect(isStale('non una data', new Date())).toBe(true)
    expect(formatDayMonth('2026-11-28T00:00:00.000Z')).toBe('28/11')
    expect(formatDayMonth('2026-03-05T23:59:00.000Z')).toBe('05/03')
  })

  it('Info: versione e data dei dati, crediti, avvertenza e consenso dello sviluppatore', async () => {
    const { wrapper: w, store } = setup({ data: { ...fixtureData, version: 'v0.10.41' } })
    store.go('about')
    await flushPromises()
    const t = w.find('.about').text()
    expect(t).toContain('Dati del gioco v0.10.41 del 28/11')
    expect(t).not.toContain('vv0')
    expect(t).toContain('Charcher')
    expect(t).toContain('non affiliato')
    expect(t).toContain('consenso')
  })

  it('la navigazione in alto: Build e Info, senza Classifica, Impostazioni né Consigliere', async () => {
    const { wrapper: w, store } = setup()
    expect(w.findAll('.top-nav button').map(b => b.text())).toEqual(['Build', 'Info'])
    await byText(w, '.top-nav button', 'Info').trigger('click')
    expect(store.state.screen).toBe('about')
    await byText(w, '.top-nav button', 'Build').trigger('click')
    expect(store.state.screen).toBe('pickMon')
  })

  it('footer fisso con il testo esatto, nessuna immagine', () => {
    const { wrapper: w } = setup()
    const f = w.find('footer.app-footer')
    expect(f.text()).toBe(FOOTER)
    expect(w.findAll('img')).toHaveLength(0)
  })

  it('banner "Dati di test" solo con i dati di prova', () => {
    expect(setup({ isFixture: true }).wrapper.find('.fixture-banner').text()).toBe('Dati di test: non sono dati del gioco')
    expect(setup({ isFixture: false }).wrapper.find('.fixture-banner').exists()).toBe(false)
  })

  it('dati non validi → schermata di errore in italiano (con footer)', () => {
    const parsed = parseGameData({ version: 1 })
    expect(parsed.ok).toBe(false)
    const w = mount(App, { props: { boot: { ok: false as const, error: parsed.ok ? '' : parsed.error } } })
    expect(w.text()).toContain('Dati di gioco non validi')
    expect(w.find('footer.app-footer').text()).toBe(FOOTER)
  })

  it('in Vitest src/data usa la fixture ed è marcata come dati di test', () => {
    expect(isFixtureData).toBe(true)
    expect(gameData?.version).toBe('fixture')
    expect(parseGameData(fixtureData)).toEqual({ ok: true, data: fixtureData })
  })
})

describe('salvataggio', () => {
  it(`salva in localStorage con la chiave ${STORAGE_KEY} e ripristina`, async () => {
    expect(STORAGE_KEY).toBe('bonk-builder:v4')
    const storage = memoryStorage()
    const { wrapper: w } = setup({ storage })
    await toPlan(w)
    const saved = JSON.parse(storage.map.get(STORAGE_KEY)!)
    expect(saved).toMatchObject({ monKey: 'bulbasaur', objective: 'damage', map: fixtureData.maps![0].key })
    expect(saved.lastResult.steps.length).toBeGreaterThanOrEqual(3)
    const again = createStore({ data: fixtureData, runner: directRunner(fixtureData), storage })
    expect(again.state.monKey).toBe('bulbasaur')
    expect(again.state.objective).toBe('damage')
    expect(again.state.lastResult?.steps.length).toBeGreaterThanOrEqual(3)
    expect(again.state.planObjective).toBe('damage')
  }, 30000)

  it('un salvataggio corrotto o di un\'altra versione dei dati non rompe nulla', () => {
    const storage = memoryStorage()
    storage.setItem(STORAGE_KEY, '{non json')
    expect(createStore({ data: fixtureData, runner: directRunner(fixtureData), storage }).state.monKey).toBeNull()
    storage.setItem(STORAGE_KEY, JSON.stringify({ monKey: 'missingno', objective: 'boh', map: 'atlantide', currentBuild: 5, lastResult: {} }))
    const s = createStore({ data: fixtureData, runner: directRunner(fixtureData), storage }).state
    expect(s).toMatchObject({ monKey: null, objective: 'damage', map: fixtureData.maps![0].key, currentBuild: null, lastResult: null })
    storage.setItem(STORAGE_KEY, JSON.stringify({ map: null }))
    expect(createStore({ data: fixtureData, runner: directRunner(fixtureData), storage }).state.map).toBeNull()
    const r = optimize(fixtureData, { monKey: 'bulbasaur', objective: 'damage', level: 40, fourthSlot: false })
    storage.setItem(STORAGE_KEY, JSON.stringify({ dataVersion: 'vecchia', monKey: 'bulbasaur', lastResult: r, currentBuild: r.build }))
    const s2 = createStore({ data: fixtureData, runner: directRunner(fixtureData), storage }).state
    expect(s2.monKey).toBe('bulbasaur')
    expect(s2.lastResult).toBeNull()
    expect(s2.currentBuild).toEqual(r.build)
    storage.setItem(STORAGE_KEY, JSON.stringify({ dataVersion: 'fixture', monKey: 'bulbasaur', lastResult: r }))
    expect(createStore({ data: fixtureData, runner: directRunner(fixtureData), storage }).state.lastResult).toBeNull()
    storage.setItem(STORAGE_KEY, JSON.stringify({ dataVersion: 'fixture', monKey: 'bulbasaur', lastResult: r, planObjective: 'damage' }))
    expect(createStore({ data: fixtureData, runner: directRunner(fixtureData), storage }).state.lastResult).toEqual(r)
    // piano salvato prima del Round 13 (senza elementi della mappa): si carica con il consiglio vuoto
    const { mapAdvice: _m, ...old } = r
    storage.setItem(STORAGE_KEY, JSON.stringify({ dataVersion: 'fixture', monKey: 'bulbasaur', lastResult: { ...old, build: { ...r.build, mapPicks: undefined } }, planObjective: 'damage' }))
    expect(createStore({ data: fixtureData, runner: directRunner(fixtureData), storage }).state.lastResult?.mapAdvice).toBeNull()
  })

  it('se lo storage lancia eccezioni l\'app funziona lo stesso', async () => {
    const { wrapper: w, store } = setup({ storage: throwingStorage })
    await toPlan(w)
    expect(store.state.screen).toBe('plan')
    expect(w.findAll('.plan-step').length).toBeGreaterThanOrEqual(3)
    expect(setup({ storage: null }).wrapper.text()).toContain('Bulbasaur')
  }, 30000)

  it('browserStorage() ritorna null se l\'accesso a localStorage lancia', () => {
    const desc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('SecurityError') } })
    try {
      expect(browserStorage()).toBeNull()
    } finally {
      if (desc) Object.defineProperty(globalThis, 'localStorage', desc)
      else delete (globalThis as { localStorage?: unknown }).localStorage
    }
  })
})

describe('runner con Web Worker', () => {
  class FakeWorker implements WorkerLike {
    state: WorkerState = {}
    sent: WorkerRequest[] = []
    onmessage: ((e: { data: WorkerResponse }) => void) | null = null
    onerror: ((e: { message?: string }) => void) | null = null
    postMessage(msg: WorkerRequest) {
      this.sent.push(msg)
      const res = handleMessage(msg, this.state)
      queueMicrotask(() => this.onmessage?.({ data: res }))
    }
    terminate() {}
  }

  it('invia i dati solo col primo messaggio e risolve i risultati in ordine', async () => {
    const fake = new FakeWorker()
    let created = 0
    const run = createWorkerRunner(fixtureData, () => { created++; return fake })
    const req = { monKey: 'bulbasaur', objective: 'damage' as const, level: 40, fourthSlot: false }
    const [a, b] = await Promise.all([run(req), run({ ...req, objective: 'survival' })])
    expect(created).toBe(1)
    expect(fake.sent[0].data).toBe(fixtureData)
    expect(fake.sent[1].data).toBeUndefined()
    expect(a).toEqual(optimize(fixtureData, req))
    expect(b).toEqual(optimize(fixtureData, { ...req, objective: 'survival' }))
  })

  it('gli errori del worker diventano promesse rifiutate', async () => {
    const run = createWorkerRunner(fixtureData, () => new FakeWorker())
    await expect(run({ monKey: 'missingno', objective: 'damage', level: 40, fourthSlot: false })).rejects.toThrow('Pokémon sconosciuto')
  })

  it('se il worker non si avvia la promessa è rifiutata con un messaggio italiano', async () => {
    const run = createWorkerRunner(fixtureData, () => { throw new Error('no') })
    await expect(run({ monKey: 'bulbasaur', objective: 'damage', level: 40, fourthSlot: false })).rejects.toThrow('calcolo in background')
  })

  it('un errore non gestito del worker rifiuta le richieste in corso e ricrea il worker', async () => {
    const workers: WorkerLike[] = []
    const run = createWorkerRunner(fixtureData, () => {
      const w: WorkerLike = { onmessage: null, onerror: null, postMessage() {}, terminate() {} }
      workers.push(w)
      return w
    })
    const p = run({ monKey: 'bulbasaur', objective: 'damage', level: 40, fourthSlot: false })
    workers[0].onerror?.({ message: 'crash' })
    await expect(p).rejects.toThrow('crash')
    void run({ monKey: 'bulbasaur', objective: 'damage', level: 40, fourthSlot: false }).catch(() => {})
    expect(workers).toHaveLength(2)
  })
})

describe('runner senza Web Worker', () => {
  const req = { monKey: 'bulbasaur', objective: 'damage' as const, level: 40, fourthSlot: false }
  it('se il worker non si avvia e c\'è un ripiego, calcola sul thread principale', async () => {
    const run = createWorkerRunner(fixtureData, () => { throw new Error('no') }, async r => optimize(fixtureData, r))
    await expect(run(req)).resolves.toEqual(optimize(fixtureData, req))
  })
  it('se il worker va in errore prima di rispondere, le richieste in corso passano al ripiego', async () => {
    const workers: WorkerLike[] = []
    const run = createWorkerRunner(fixtureData, () => {
      const w: WorkerLike = { onmessage: null, onerror: null, postMessage() {}, terminate() {} }
      workers.push(w)
      return w
    }, async r => optimize(fixtureData, r))
    const p = run(req)
    workers[0].onerror?.({ message: 'blob bloccato' })
    await expect(p).resolves.toEqual(optimize(fixtureData, req))
    await expect(run(req)).resolves.toEqual(optimize(fixtureData, req))
    expect(workers).toHaveLength(1)
  })
})

describe('PillButton disabilitato', () => {
  it('non emette click quando disabled', async () => {
    const w = mount(PillButton, { props: { color: 'red', disabled: true }, slots: { default: 'Vai' } })
    expect(w.attributes('disabled')).toBeDefined()
    await w.trigger('click')
    expect(w.emitted('click')).toBeUndefined()
  })
})

describe('classifica', () => {
  const map = fixtureData.maps![0].key
  const e = (mon: string, score: number) => ({ mon, score, axes: { dps: 1000, ehp: 2000, clear: 3000 }, unmodeled: mon === 'machop' ? 2 : 0 })
  const normal = { survival: [e('squirtle', 3)], speed: [e('machop', 2)], damage: [e('bulbasaur', 2), e('machop', 1.9)] }
  const nightmare = { survival: [e('machop', 2.5)], speed: [e('squirtle', 2)], damage: [e('machop', 1.5)] }
  const raw = {
    dataVersion: fixtureData.version, generatedAt: '2026-11-28T10:00:00.000Z', level: 50, candidates: 4,
    maps: { [map]: { 0: normal, 2: nightmare } },
  }

  it('parseRankings accetta solo la stessa versione dei dati, mappe, difficoltà e Pokémon esistenti', () => {
    expect(parseRankings(raw, fixtureData)).not.toBeNull()
    expect(parseRankings({ ...raw, dataVersion: 'altra' }, fixtureData)).toBeNull()
    expect(parseRankings({ ...raw, maps: { atlantide: raw.maps[map] } }, fixtureData)).toBeNull()
    expect(parseRankings({ ...raw, maps: { [map]: { 0: { ...normal, speed: [e('missingno', 1)] } } } }, fixtureData)).toBeNull()
    expect(parseRankings({ ...raw, maps: { [map]: { 9: normal } } }, fixtureData)).toBeNull()
    // forma precedente (mappa → modalità, senza difficoltà): non si mostra
    expect(parseRankings({ ...raw, maps: { [map]: normal } }, fixtureData)).toBeNull()
    expect(parseRankings({ nulla: 1 }, fixtureData)).toBeNull()
  })

  it('classifica con la simulazione delle ondate: niente KO, danno alle ondate né tempi (campi facoltativi)', async () => {
    const withRun = {
      ...raw,
      maps: { [map]: { 0: {
        survival: [{ ...e('squirtle', 3), survivedSec: 1500, kos: 900, completed: false }],
        speed: [{ ...e('machop', 2), survivedSec: 1800, kos: 1000, completed: true }],
        damage: [{ ...e('bulbasaur', 2), survivedSec: 1800, kos: 12345, completed: true }],
      } } },
    }
    const parsed = parseRankings(withRun, fixtureData)
    expect(parsed?.maps[map]!['0']!.damage[0]!.kos).toBe(12345)
    const { wrapper: w } = setup({ rankings: parsed })
    await byText(w, '.segmented__btn', 'KO').trigger('click')
    // solo valori generali della build: i KO e il danno alle ondate della simulazione non si mostrano
    expect(w.find('.rank-card').text()).not.toContain('12.345')
    expect(w.find('.rank-card').text()).not.toContain('Danno alle ondate')
    expect(w.find('.rank-card').text()).not.toContain('Completata')
    expect(w.find('.rank-card').text()).toContain('DPS sui boss 1000')
    await byText(w, '.segmented__btn', 'Sopravvivenza').trigger('click')
    expect(w.find('.rank-card').text()).not.toContain('min')
    await byText(w, '.segmented__btn', 'Speedrun').trigger('click')
    expect(w.find('.rank-card').text()).not.toContain('Completata')
    expect(w.find('.rank-card').text()).not.toContain('min')
  })

  it('Sopravvivenza: una classifica sola (livello Normale), selettore della difficoltà disattivato con la nota', async () => {
    const seen: OptimizeRequest[] = []
    const runner: Runner = async req => { seen.push(req); return optimize(fixtureData, req) }
    const { wrapper: w, store } = setup({ runner, rankings: parseRankings(raw, fixtureData) })
    await byText(w, '.segmented__btn', 'KO').trigger('click')
    await byText(w, '.segmented__btn', 'Incubo').trigger('click')
    await byText(w, '.segmented__btn', 'Sopravvivenza').trigger('click')
    const group = w.find('[aria-label="Difficoltà della classifica"]')
    expect(group.findAll('button').every(b => b.attributes('disabled') !== undefined)).toBe(true)
    expect(group.find('[aria-pressed="true"]').text()).toBe('✓ Normale')
    expect(w.text()).toContain('La Sopravvivenza si gioca sempre a difficoltà Normale.')
    // la classifica del livello 0, anche con Incubo scelto per le altre modalità
    expect(w.findAll('.rank-card').map(c => c.text())).toEqual([expect.stringContaining('Squirtle')])
    await byText(w, '.rank-card button', 'Vedi la build').trigger('click')
    await flushPromises()
    expect(seen[0]!.objective).toBe('survival')
    expect(seen[0]!.difficulty).toBeUndefined()
    expect(store.state.lastResult?.build.difficulty).toBeUndefined()
    expect(w.find('.plan-context').text()).toContain('Difficoltà: Normale')
  }, 30000)

  it('«Vedi la build» con la build salvata: piano subito dalla build, nessun ricalcolo dalla scheda', async () => {
    const req: OptimizeRequest = { monKey: 'bulbasaur', objective: 'damage', level: ENDGAME_LEVEL, fourthSlot: true, labMax: true, levelFromRun: true, map }
    const saved = optimize(fixtureData, req).build
    const withBuild = { ...raw, maps: { [map]: { ...raw.maps[map], 0: { ...normal, damage: [{ ...e('bulbasaur', 2), build: saved }] } } } }
    const calls: { req: OptimizeRequest; saved?: Build }[] = []
    const inner = directRunner(fixtureData)
    const runner: Runner = async (r, b) => { calls.push({ req: r, ...(b ? { saved: b } : {}) }); return inner(r, b) }
    const { wrapper: w, store } = setup({ runner, rankings: parseRankings(withBuild, fixtureData) })
    await byText(w, '.segmented__btn', 'KO').trigger('click')
    await byText(w, '.rank-card button', 'Vedi la build').trigger('click')
    await flushPromises()
    expect(calls).toHaveLength(1)
    expect(calls[0]!.saved).toEqual(saved)
    expect(store.state.planFromSaved).toBe(true)
    expect(store.state.lastResult?.build).toEqual(saved)
    expect(w.text()).not.toContain('Ricalcola')
  }, 60000)

  it('Info: lo stato della classifica, nessun pulsante di calcolo', async () => {
    const build = { monKey: 'bulbasaur', level: 40, moves: [], unions: [], items: {}, relics: [], vitamins: {}, map }
    const withBuild = { ...raw, maps: { [map]: { ...raw.maps[map], 0: { ...normal, damage: [{ ...e('bulbasaur', 2), build }, e('machop', 1.9)] } } } }
    const st = rankingStatus(withBuild, fixtureData)
    expect(st).toMatchObject({ valid: true, dataVersion: fixtureData.version, maps: 1, entries: 7, withBuild: 1, stale: [] })
    const { wrapper: w } = setup({ rankings: parseRankings(withBuild, fixtureData), rankingStatus: st })
    await byText(w, '.top-nav__btn', 'Info').trigger('click')
    expect(w.text()).toContain('Aggiornata con i dati del gioco')
    expect(w.text()).toContain('Build salvate: 1 su 7')
    expect(w.text()).not.toContain('Ricalcolo di tutti i Pokémon')
    expect(w.find('.about').findAll('button')).toHaveLength(0)
    // classifica di altri dati: si vede da quali, e va ricalcolata
    const old = rankingStatus({ ...raw, dataVersion: 'v0.0.1' }, fixtureData)
    expect(old).toMatchObject({ valid: false, dataVersion: 'v0.0.1' })
    const { wrapper: w2 } = setup({ rankingStatus: old })
    await byText(w2, '.top-nav__btn', 'Info').trigger('click')
    expect(w2.text()).toContain('Da ricalcolare')
    expect(w2.text()).toContain('sui dati v0.0.1')
    expect(rankingStatus({ nulla: 1 }, fixtureData)).toMatchObject({ valid: false, dataVersion: null, entries: 0 })
  })

  it('la sezione Build apre la classifica: podio con le corone, il resto espandibile, filtro per nome', async () => {
    const four = { ...raw, maps: { [map]: { ...raw.maps[map], 0: { ...normal, damage: [e('bulbasaur', 3), e('machop', 2.9), e('squirtle', 2.8), e('eevee', 2.7)] } } } }
    const { wrapper: w, store } = setup({ rankings: parseRankings(four, fixtureData) })
    expect(store.state.screen).toBe('pickMon')
    expect(w.find('.mon-pick').exists()).toBe(false)
    await byText(w, '.segmented__btn', 'KO').trigger('click')
    const podium = w.find('.rank-list--podium').findAll('.rank-card')
    expect(podium.map(c => c.classes().find(k => k.startsWith('rank-card--')))).toEqual(['rank-card--oro', 'rank-card--argento', 'rank-card--bronzo'])
    expect(podium.every(c => c.find('.rank-card__crown').exists())).toBe(true)
    expect(podium[0]!.text()).toContain('Bulbasaur')
    const more = w.find('details.rank-more')
    expect(more.attributes('open')).toBeUndefined()
    expect(more.find('summary').text()).toBe('Vedi altri Pokémon in classifica')
    expect(more.find('.rank-card').text()).toContain('Eevee')
    expect(more.find('.rank-card__crown').exists()).toBe(false)
    await w.find('.ranking input[type="search"]').setValue('eev')
    expect(w.find('.rank-list--podium').exists()).toBe(false)
    expect(w.findAll('.rank-card').map(c => c.text())).toEqual([expect.stringContaining('Eevee')])
    await w.find('.ranking input[type="search"]').setValue('zzz')
    expect(w.text()).toContain('Nessun Pokémon con questo nome in questa classifica.')
  })

  it('«Vedi altri Pokémon»: dopo le voci con la build tutti gli altri, posti di seguito, la stima rapida segnata', async () => {
    const three = { ...raw, maps: { [map]: { ...raw.maps[map], 0: { ...normal, damage: [e('bulbasaur', 3), e('machop', 2.9)] } } } }
    const oth = (mon: string, score: number, quick?: boolean) => ({ mon, score, axes: { dps: 10, ehp: 20, clear: 1 }, unmodeled: 0, ...(quick ? { quick } : {}) })
    // un Pokémon già nella lista non si ripete
    const withOthers = { ...three, others: { [map]: { 0: { damage: [oth('machop', 2.5), oth('squirtle', 2.4), oth('eevee', 2, true)] } } } }
    const calls: { saved?: Build }[] = []
    const inner = directRunner(fixtureData)
    const runner: Runner = async (r, b) => { calls.push(b ? { saved: b } : {}); return inner(r, b) }
    const { wrapper: w, store } = setup({ runner, rankings: parseRankings(withOthers, fixtureData) })
    await byText(w, '.segmented__btn', 'KO').trigger('click')
    const podium = w.find('.rank-list--podium').findAll('.rank-card')
    expect(podium.map(c => c.find('.mon-card').text())).toEqual([expect.stringContaining('Bulbasaur'), expect.stringContaining('Machop'), expect.stringContaining('Squirtle')])
    const more = w.find('details.rank-more').findAll('.rank-card')
    expect(more.map(c => c.find('.rank-card__num').text())).toEqual(['4'])
    expect(more[0]!.text()).toContain('Eevee')
    expect(more[0]!.find('.rank-card__quick').text()).toBe('stima rapida')
    expect(podium.some(c => c.find('.rank-card__quick').exists())).toBe(false)
    // cerca anche tra gli altri
    await w.find('.ranking input[type="search"]').setValue('eev')
    expect(w.findAll('.rank-card').map(c => c.find('.rank-card__num').text())).toEqual(['4'])
    // senza build salvata: si cerca al clic
    await byText(w, '.rank-card button', 'Vedi la build').trigger('click')
    await flushPromises()
    expect(calls).toEqual([{}])
    expect(store.state.lastResult?.build.monKey).toBe('eevee')
  }, 30000)

  it('dalla build, «Indietro» torna alla classifica', async () => {
    const { wrapper: w, store } = setup({ rankings: parseRankings(raw, fixtureData) })
    await byText(w, '.segmented__btn', 'KO').trigger('click')
    await byText(w, '.rank-card button', 'Vedi la build').trigger('click')
    await flushPromises()
    expect(store.state.screen).toBe('plan')
    expect(w.text()).not.toContain('Cambia modalità o mappa')
    await byText(w, '.plan__back', 'Indietro').trigger('click')
    expect(store.state.screen).toBe('pickMon')
    expect(w.find('.rank-list--podium').exists()).toBe(true)
    expect(w.find('.segmented__btn--on').text()).toContain('KO')
  }, 30000)

  it('dalla build aperta dalla scelta della modalità, «Indietro» torna lì; niente «Torna all\'ultimo piano»', async () => {
    const { wrapper: w, store } = setup()
    store.pickMon('bulbasaur')
    await flushPromises()
    await store.calculate()
    await flushPromises()
    expect(store.state.screen).toBe('plan')
    await byText(w, '.plan__back', 'Indietro').trigger('click')
    expect(store.state.screen).toBe('pickMode')
    store.go('pickMon')
    await flushPromises()
    expect(w.text()).not.toContain("Torna all'ultimo piano")
  }, 60000)

  it('senza classifica valida la sezione Build mostra l\'elenco dei Pokémon', async () => {
    const { wrapper: w, store } = setup()
    store.go('ranking')
    await flushPromises()
    expect(w.findAll('.mon-pick')).toHaveLength(fixtureData.mons.length)
    expect(w.find('.rank-list').exists()).toBe(false)
  })

  it('mostra i Pokémon per modalità e mappa, con il distacco dal primo, e apre la build', async () => {
    const seen: unknown[] = []
    const runner: Runner = async req => { seen.push(req); return optimize(fixtureData, req) }
    const { wrapper: w, store } = setup({ runner, rankings: parseRankings(raw, fixtureData) })
    await byText(w, '.segmented__btn', 'KO').trigger('click')
    const cards = w.findAll('.rank-card')
    expect(cards).toHaveLength(2)
    expect(cards[0].text()).toContain('Bulbasaur')
    expect(cards[0].text()).toContain('Il migliore')
    expect(cards[1].text()).toContain('Machop')
    expect(cards[1].text()).toContain('−10% rispetto al primo')
    expect(cards[1].text()).toContain('2 effetti non valutati')
    await byText(w, '.segmented__btn', 'Sopravvivenza').trigger('click')
    expect(w.findAll('.rank-card').map(c => c.text())).toEqual([expect.stringContaining('Squirtle')])
    await byText(w, '.rank-card button', 'Vedi la build').trigger('click')
    await flushPromises()
    expect(seen).toEqual([expect.objectContaining({ monKey: 'squirtle', objective: 'survival', map })])
    expect(store.state.screen).toBe('plan')
    // statistiche nella finestra del pulsante icona accanto a nome e modalità
    await w.find('.readout__stats').trigger('click')
    // (i test precedenti possono aver lasciato altre finestre nel body: conta l'ultima)
    const sheet = [...document.body.querySelectorAll('dialog .stat-sheet')].at(-1)!
    expect(sheet.closest('dialog')!.open).toBe(true)
    expect(sheet.textContent).toContain('Danni al secondo')
    expect(sheet.textContent).toContain('PS massimi')
  }, 30000)

  it('la difficoltà sceglie la classifica di quel livello e passa alla build', async () => {
    const seen: OptimizeRequest[] = []
    const runner: Runner = async req => { seen.push(req); return optimize(fixtureData, req) }
    const { wrapper: w, store } = setup({ runner, rankings: parseRankings(raw, fixtureData) })
    expect(w.find('[aria-label="Difficoltà della classifica"]').findAll('button').map(b => b.text())).toEqual(['✓ Normale', 'Difficile', 'Incubo'])
    await byText(w, '.segmented__btn', 'KO').trigger('click')
    await byText(w, '.segmented__btn', 'Difficile').trigger('click')
    expect(w.findAll('.rank-card')).toHaveLength(0)
    expect(w.text()).toContain('Nessun Pokémon in classifica')
    await byText(w, '.segmented__btn', 'Incubo').trigger('click')
    expect(w.findAll('.rank-card').map(c => c.text())).toEqual([expect.stringContaining('Machop')])
    await byText(w, '.rank-card button', 'Vedi la build').trigger('click')
    await flushPromises()
    expect(seen).toEqual([expect.objectContaining({ monKey: 'machop', objective: 'damage', map, difficulty: 2 })])
    expect(store.state.difficulty).toBe(2)
    expect(w.find('.plan-context').text()).toContain('Difficoltà: Incubo')
  }, 30000)
})

describe('cosa fare in mappa', () => {
  const r = optimize(fixtureData, { monKey: 'bulbasaur', objective: 'damage', level: 50, fourthSlot: true, labMax: true, map: 'prato' })
  async function plan(objective: 'damage' | 'speed' | 'survival', build = r.build) {
    const s = setup()
    s.store.state.lastResult = { ...r, build }
    s.store.state.planObjective = objective
    s.store.go('plan')
    await flushPromises()
    return s.wrapper.find('.map-guide')
  }
  it('mostra cosa fare, cosa valutare e cosa evitare, distinguendo i fatti del gioco dai consigli', async () => {
    const g = await plan('speed')
    expect(g.text()).toContain('Da fare')
    expect(g.text()).toContain('Da evitare')
    expect(g.text()).toContain('Percorso classico')
    expect(g.text()).toContain('Grido di Rhydon')
    expect(g.findAll('.guide-basis--gioco').length).toBeGreaterThan(0)
    expect(g.findAll('.guide-basis--consiglio').length).toBeGreaterThan(0)
  })
  it('la Macchina di Bill compare solo se la build ha Unioni', async () => {
    expect((await plan('damage', { ...r.build, unions: [] })).text()).not.toContain('Macchina di Bill')
    expect((await plan('damage', { ...r.build, unions: [['razor-leaf', 'solar-beam']] })).text()).toContain('Macchina di Bill')
  })
  it('in Sopravvivenza niente santuario né attività della sola partita classica', async () => {
    const t = (await plan('survival')).text()
    expect(t).toContain('Frammento di cometa')
    expect(t).not.toContain('Santuario')
    expect(t).not.toContain('Altare di Gengar')
  })
  it('per una mappa del gioco mostra santuario, leggendario e clima rispetto alle mosse', async () => {
    const t = (await plan('speed', { ...r.build, map: 'forest' })).text()
    expect(t).toContain('Santuario del Bosco')
    expect(t).toContain('Pioggia')
    expect(t).toMatch(/delle zone/)
  })
  it('KO spiega che la classifica conta i KO', async () => {
    expect((await plan('damage')).text()).toContain('conta i KO')
  })
})
