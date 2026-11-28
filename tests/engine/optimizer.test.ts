import { describe, test, expect } from 'vitest'
import {
  VITAMIN_MAX_LEVEL, levelUps, movePicks, optimize, vitaminChoices, vitaminLevelBudget, vitaminSlots,
} from '../../src/engine/optimizer'
import type { OptimizeRequest } from '../../src/engine/optimizer'
import { handleMessage } from '../../src/engine/optimizer.worker'
import type { WorkerState } from '../../src/engine/optimizer.worker'
import { evaluate } from '../../src/engine/objectives'
import type { Build } from '../../src/engine/types'
import { fixtureData as data } from '../fixtures/game-data.fixture'
import { makeScaleData } from '../fixtures/scale-data.fixture'

const req: OptimizeRequest = { monKey: 'bulbasaur', objective: 'damage', level: 40, fourthSlot: false }
const r = optimize(data, req)
const item = (k: string) => data.items.find(i => i.key === k)!
const totalCopies = (b: Build) => Object.values(b.items).reduce((a, n) => a + n, 0)
const moveSet = (b: Build) => [...b.moves].sort().join(',')
/** Slot occupati: ogni Unione mette due mosse in un solo slot (la fusione). */
const usedSlots = (b: Build) => b.moves.length - b.unions.length

const fixedBuild: Build = {
  monKey: 'bulbasaur', level: 40,
  moves: ['tackle', 'quick-attack', 'leech-seed'],
  unions: [],
  items: { 'oran-berry': 2, 'quick-powder': 1 },
  relics: ['lucky-coin'],
  vitamins: {},
}

describe('ottimizzatore', () => {
  test('rispetta gli slot: la fusione occupa uno slot e libera quello dell\'altra mossa', () => {
    expect(usedSlots(r.build)).toBeLessThanOrEqual(3)
    expect(r.build.moves.length).toBeGreaterThanOrEqual(3)
    expect(r.build.unions.length).toBeGreaterThan(0)
    expect(r.build.moves.length).toBeGreaterThan(usedSlots(r.build))
  })

  test('mosse limitate dalle scelte di livello: ognuna portata al livello massimo', () => {
    // livello 40: 39 scelte; 4 mosse al livello 8 = 3 + 4 × 7 = 31, 5 mosse = 39
    expect(levelUps(40)).toBe(39)
    expect(movePicks(1)).toBe(7)
    expect(movePicks(4)).toBe(31)
    for (const o of ['survival', 'speed', 'damage'] as const) {
      for (const level of [10, 20, 40]) {
        const b = optimize(data, { ...req, objective: o, level, beamWidth: 20 }).build
        expect(movePicks(b.moves.length), `${o} ${level}`).toBeLessThanOrEqual(levelUps(level))
      }
    }
    expect(optimize(data, { ...req, level: 10, beamWidth: 20 }).build.moves.length).toBe(1)
  })

  test('4° slot con Laboratorio', () => {
    const b = optimize(data, { ...req, fourthSlot: true }).build
    expect(usedSlots(b)).toBeLessThanOrEqual(4)
    expect(usedSlots(b)).toBeGreaterThan(usedSlots(r.build))
  })

  test('solo mosse apprendibili', () => {
    const m = data.mons.find(x => x.key === 'bulbasaur')!
    for (const k of r.build.moves) expect(m.learnable).toContain(k)
  })

  test('rispetta max copie', () => {
    for (const [k, n] of Object.entries(r.build.items)) expect(n).toBeLessThanOrEqual(item(k).max)
  })

  test('batte una build casuale fissa', () => expect(r.score.total).toBeGreaterThan(evaluate(fixedBuild, data, 'damage').total))

  test('obiettivi diversi danno build diverse', () =>
    expect(optimize(data, { ...req, objective: 'survival' }).build).not.toEqual(optimize(data, { ...req, objective: 'damage' }).build))

  test('prestazioni', () => {
    const t = performance.now()
    optimize(data, req)
    expect(performance.now() - t).toBeLessThan(1500)
  })

  test('al massimo 6 copie di strumenti in totale', () => {
    for (const objective of ['survival', 'speed', 'damage'] as const) {
      const b = optimize(data, { ...req, objective }).build
      expect(totalCopies(b)).toBeLessThanOrEqual(6)
      expect(totalCopies(b)).toBeGreaterThan(0)
      for (const [k, n] of Object.entries(b.items)) {
        expect(n).toBeGreaterThan(0)
        expect(n).toBeLessThanOrEqual(item(k).max)
      }
    }
  })

  test('Reliquie: al massimo 3, distinte e note', () => {
    for (const objective of ['survival', 'speed', 'damage'] as const) {
      const b = optimize(data, { ...req, objective }).build
      expect(b.relics.length).toBeLessThanOrEqual(3)
      expect(new Set(b.relics).size).toBe(b.relics.length)
      for (const k of b.relics) expect(data.relics.map(x => x.key)).toContain(k)
    }
  })

  test('unioni valide: solo tra mosse scelte, ogni mossa in al più un\'Unione', () => {
    const b = optimize(data, { ...req, fourthSlot: true }).build
    expect(b.unions.length).toBeLessThanOrEqual(Math.floor(b.moves.length / 2))
    const used = b.unions.flat()
    expect(new Set(used).size).toBe(used.length)
    for (const k of used) expect(b.moves).toContain(k)
  })

  test('strumenti posseduti: bloccati nella build e contati nelle 6 copie', () => {
    const owned = ['rage-candy-bar', 'oran-berry']
    for (const objective of ['survival', 'speed', 'damage'] as const) {
      const b = optimize(data, { ...req, objective, ownedItems: owned }).build
      for (const k of owned) expect(b.items[k]).toBeGreaterThanOrEqual(1)
      expect(totalCopies(b)).toBeLessThanOrEqual(6)
    }
    // Senza obbligo, per Sopravvivenza la Caramelo Furia (non valutata) non verrebbe scelta.
    expect(optimize(data, { ...req, objective: 'survival' }).build.items['rage-candy-bar']).toBeUndefined()
  })

  test('strumento posseduto sconosciuto o troppi strumenti: errore chiaro', () => {
    expect(() => optimize(data, { ...req, ownedItems: ['nope'] })).toThrow(/Strumento sconosciuto/)
    const many = data.items.map(i => i.key) // 8 strumenti > 6 copie
    expect(() => optimize(data, { ...req, ownedItems: many })).toThrow(/al massimo 6/)
  })

  test('vitamine (tabella del gioco): slot, livello massimo e livelli avanzati dalle mosse', () => {
    const keys = vitaminChoices(data).map(v => v.key)
    expect(keys).not.toContain('loaded-dice')
    for (const o of ['survival', 'speed', 'damage'] as const) {
      for (const labMax of [false, true]) {
        const b = optimize(data, { ...req, objective: o, level: 50, labMax }).build
        const levels = Object.values(b.vitamins)
        for (const k of Object.keys(b.vitamins)) expect(keys).toContain(k)
        for (const n of levels) { expect(n).toBeGreaterThan(0); expect(n).toBeLessThanOrEqual(VITAMIN_MAX_LEVEL) }
        expect(levels.length).toBeLessThanOrEqual(vitaminSlots(data, labMax))
        expect(levels.reduce((a, n) => a + n, 0)).toBeLessThanOrEqual(vitaminLevelBudget(50, b.moves.length, vitaminSlots(data, labMax)))
      }
    }
    expect(vitaminSlots(data, false)).toBe(3)
    expect(vitaminSlots(data, true)).toBe(5)
    expect(Object.keys(r.build.vitamins).length).toBeGreaterThan(0)
  })

  test('obiettivi: Speedrun premia il danno a élite e capi, Danno massimo l\'area (build diverse)', () => {
    const speed = optimize(data, { ...req, objective: 'speed' }).build
    const damage = optimize(data, { ...req, objective: 'damage' }).build
    expect(speed).not.toEqual(damage)
    expect(speed.items['expert-belt']).toBeGreaterThan(0)
    expect(damage.items['expert-belt']).toBeUndefined()
    expect(damage.items['wide-lens']).toBeGreaterThan(0)
    expect(speed.items['wide-lens']).toBeUndefined()
  })

  test('deterministico', () => {
    expect(optimize(data, req)).toEqual(optimize(data, req))
    expect(optimize(data, { ...req, objective: 'speed', fourthSlot: true })).toEqual(optimize(data, { ...req, objective: 'speed', fourthSlot: true }))
  })

  test('score è evaluate() della build finale', () => {
    expect(r.score).toEqual(evaluate(r.build, data, 'damage'))
    expect(r.build.monKey).toBe('bulbasaur')
    expect(r.build.level).toBe(40)
  })

  test('alternative: fino a 2, con insiemi di mosse diversi dal vincitore e tra loro, non migliori del vincitore', () => {
    expect(r.alternatives.length).toBe(2)
    const sets = [r.build, ...r.alternatives.map(a => a.build)].map(moveSet)
    expect(new Set(sets).size).toBe(3)
    for (const a of r.alternatives) {
      expect(a.score).toEqual(evaluate(a.build, data, 'damage'))
      expect(a.score.total).toBeLessThanOrEqual(r.score.total)
      expect(usedSlots(a.build)).toBeLessThanOrEqual(3)
    }
    expect(r.alternatives[0].score.total).toBeGreaterThanOrEqual(r.alternatives[1].score.total)
  })

  test('alternative impossibili: nessuna se c\'è un solo insieme di mosse', () => {
    // Machop ha 3 mosse apprendibili e 3 slot: un solo insieme possibile.
    const m = optimize(data, { ...req, monKey: 'machop' })
    expect(usedSlots(m.build)).toBeLessThanOrEqual(3)
    expect(m.alternatives).toEqual([])
  })

  test('passi: uno per elemento scelto, ordinati per guadagno, con motivazione italiana', () => {
    const b = optimize(data, { ...req, fourthSlot: true }).build
    const rr = optimize(data, { ...req, fourthSlot: true })
    expect(rr.build).toEqual(b)
    const expected = [
      ...b.moves.map(k => `move:${k}`),
      ...b.unions.map(u => `union:${u[0]}+${u[1]}`),
      ...Object.keys(b.items).map(k => `item:${k}`),
      ...b.relics.map(k => `relic:${k}`),
      ...Object.keys(b.vitamins).map(k => `vitamin:${k}`),
    ].sort()
    expect(rr.steps.map(s => `${s.kind}:${s.key}`).sort()).toEqual(expected)
    expect(rr.steps.map(s => s.order)).toEqual(rr.steps.map((_, i) => i + 1))
    // Ordine per guadagno marginale decrescente, come i contributi di evaluate().
    const delta = new Map(rr.score.contributions.map(c => [c.source, c.delta]))
    const d = rr.steps.map(s => delta.get(s.kind === 'vitamin' ? `vitamin:${s.key}` : s.key)!)
    for (let i = 1; i < d.length; i++) expect(d[i - 1]).toBeGreaterThanOrEqual(d[i])
    for (const s of rr.steps) expect(s.why).toMatch(/punteggio Danno massimo/)
    for (const s of rr.steps.filter(x => x.kind === 'vitamin')) expect(s.why).toMatch(/^\d+ livell(o|i) di .+ \(rarità comune\) · /)
    for (const s of rr.steps.filter(x => x.kind === 'item')) expect(s.why).toMatch(/^\d+ cop(ia|ie) · /)
  })

  describe('passi: effetti non valutati mai mostrati come 0', () => {
    const surv = optimize(data, { ...req, objective: 'survival', ownedItems: ['rage-candy-bar'] })
    const step = (kind: string, key: string) => surv.steps.find(s => s.kind === kind && s.key === key)!

    test('del tutto non valutato → "non valutato: <motivo>", senza percentuale', () => {
      const reason = surv.score.unmodeled.find(u => u.source === 'rage-candy-bar')!.reason
      const s = step('item', 'rage-candy-bar')
      expect(s.why).toBe(`1 copia · già posseduto · non valutato: ${reason}`)
      expect(s.why).not.toMatch(/%/)
    })

    test('Reliquia con passiva parametrica → percentuale della parte modellata + "parte non valutata"', () => {
      expect(surv.build.relics).toContain('ancient-amber')
      const reason = surv.score.unmodeled.find(u => u.source === 'ancient-amber')!.reason
      expect(step('relic', 'ancient-amber').why).toMatch(/^\+[\d,]+% punteggio Sopravvivenza · parte non valutata \(/)
      expect(step('relic', 'ancient-amber').why).toContain(`parte non valutata (${reason})`)
    })

    test('Unione → fusione con la formula del gioco: nessuna nota di stima', () => {
      expect(surv.build.unions.length).toBeGreaterThan(0)
      const [a, b] = surv.build.unions[0]
      expect(step('union', `${a}+${b}`).why).toMatch(/^\+[\d,]+% punteggio Sopravvivenza$/)
    })

    test('elementi interamente modellati: nessuna nota', () => {
      for (const s of surv.steps.filter(x => x.kind === 'move' || x.kind === 'vitamin')) expect(s.why).not.toMatch(/non valutat/)
    })
  })

  describe('candidati esclusi perché non valutabili: elencati, mai scartati in silenzio', () => {
    const surv = optimize(data, { ...req, objective: 'survival' })
    const reasonOf = (res: typeof surv, k: string) => res.excluded.filter(u => u.source === k).map(u => u.reason)

    test('strumento condizionale fuori dal suo obiettivo e Reliquie con passiva non modellata', () => {
      expect(surv.build.items['rage-candy-bar']).toBeUndefined()
      expect(reasonOf(surv, 'rage-candy-bar')).toEqual(['dipende dai PS bassi: valutato solo per Danno massimo'])
      expect(surv.build.relics).not.toContain('ember-core')
      expect(reasonOf(surv, 'ember-core')).toEqual(['Reliquia senza effetti noti: non valutata'])
      expect(surv.build.relics).not.toContain('lucky-coin')
      expect(reasonOf(surv, 'lucky-coin')).toEqual(['passiva della reliquia non modellata', 'statistica non valutata: gold'])
    })

    test('nessun escluso è nella build finale; nessun duplicato; ordine deterministico', () => {
      for (const res of [surv, r, optimize(data, { ...req, objective: 'speed', fourthSlot: true })]) {
        const inBuild = new Set([...Object.keys(res.build.items), ...res.build.relics])
        for (const u of res.excluded) expect(inBuild.has(u.source)).toBe(false)
        const keys = res.excluded.map(u => `${u.source}\u0000${u.reason}`)
        expect(new Set(keys).size).toBe(keys.length)
        expect(keys).toEqual([...keys].sort())
      }
      expect(optimize(data, { ...req, objective: 'survival' }).excluded).toEqual(surv.excluded)
    })

    test('i candidati con guadagno modellato positivo non sono esclusi', () => {
      // quick-powder (moveSpeed) e oran-berry (PS) migliorano la Sopravvivenza: valutati normalmente.
      expect(reasonOf(surv, 'oran-berry')).toEqual([])
      expect(reasonOf(surv, 'quick-powder')).toEqual([])
    })
  })

  test('effetto speciale con costante provvisoria: il passo è marcato "(stima)"', () => {
    const dmg = optimize(data, { ...req, ownedItems: ['rage-candy-bar'] })
    expect(dmg.score.estimatedSources).toContain('rage-candy-bar')
    const s = dmg.steps.find(x => x.kind === 'item' && x.key === 'rage-candy-bar')!
    expect(s.why).toMatch(/^1 copia · già posseduto · \+[\d,]+% punteggio Danno massimo \(stima\)$/)
    for (const x of dmg.steps.filter(y => y.kind === 'move')) expect(x.why).not.toContain('(stima)')
  })

  test('Pokémon sconosciuto: errore chiaro', () => {
    expect(() => optimize(data, { ...req, monKey: 'missingno' })).toThrow(/Pokémon sconosciuto/)
  })

  test('beamWidth piccolo funziona ancora', () => {
    const s = optimize(data, { ...req, beamWidth: 1 })
    expect(usedSlots(s.build)).toBeLessThanOrEqual(3)
    expect(r.score.total).toBeGreaterThanOrEqual(s.score.total)
  })
})

describe('worker dell\'ottimizzatore', () => {
  test('primo messaggio con i dati → risultato; i dati restano in cache', () => {
    const state: WorkerState = {}
    expect(handleMessage({ type: 'optimize', req, data }, state)).toEqual({ type: 'result', result: optimize(data, req) })
    expect(handleMessage({ type: 'optimize', req: { ...req, objective: 'survival' } }, state))
      .toEqual({ type: 'result', result: optimize(data, { ...req, objective: 'survival' }) })
  })

  test('senza dati → errore', () => {
    const out = handleMessage({ type: 'optimize', req }, {})
    expect(out.type).toBe('error')
    if (out.type === 'error') expect(out.message).toMatch(/dati di gioco/)
  })

  test('eccezione dell\'ottimizzatore → errore', () => {
    expect(handleMessage({ type: 'optimize', req: { ...req, monKey: 'missingno' }, data }, {}))
      .toEqual({ type: 'error', message: expect.stringMatching(/Pokémon sconosciuto/) })
  })

  test('messaggio sconosciuto → errore', () => {
    expect(handleMessage({ type: 'boh' } as never, {}).type).toBe('error')
  })
})

describe('prestazioni su dati di dimensioni realistiche (fixture sintetica)', () => {
  const scale = makeScaleData()

  test('dimensioni della fixture', () => {
    expect(scale.mons.length).toBe(151)
    expect(scale.mons.find(m => m.key === 'scale-mon')!.learnable.length).toBe(40)
    expect(scale.moves.length).toBe(165)
    expect(scale.fusions.length).toBe(165)
    expect(scale.items.length).toBe(190)
    expect(scale.relics.length).toBe(32)
    expect(scale.passives.length).toBe(100)
  })

  test('scala: 4 slot, < 1500 ms', () => {
    const t = performance.now()
    const out = optimize(scale, { monKey: 'scale-mon', objective: 'damage', level: 40, fourthSlot: true })
    const ms = performance.now() - t
    console.info(`[prestazioni] scala, 4 slot, damage: ${ms.toFixed(0)} ms`)
    expect(ms).toBeLessThan(1500)
    expect(usedSlots(out.build)).toBe(4)
    expect(totalCopies(out.build)).toBeLessThanOrEqual(6)
    expect(out.alternatives.length).toBe(2)
  })

  test('il vincitore non è mai peggiore delle alternative (anche quando sono completate a parte)', () => {
    for (const objective of ['survival', 'speed', 'damage'] as const) {
      const out = optimize(scale, { monKey: 'mon-7', objective, level: 40, fourthSlot: true })
      for (const a of out.alternatives) expect(a.score.total).toBeLessThanOrEqual(out.score.total)
    }
  })
})

describe('Laboratorio e mappa nella richiesta', () => {
  test('labMax sblocca la 4ª mossa e passa mappa e Laboratorio alla build', () => {
    const r = optimize(data, { ...req, labMax: true, map: 'prato', beamWidth: 20 })
    expect(r.build.labMax).toBe(true)
    expect(r.build.map).toBe('prato')
    expect(usedSlots(r.build)).toBeLessThanOrEqual(4)
    expect(r.build.moves.length).toBeGreaterThanOrEqual(4)
  })
})
