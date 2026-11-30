import { describe, test, expect } from 'vitest'
import {
  MAX_ITEM_COPIES, MOVE_SLOTS, VITAMIN_MAX_LEVEL, buildPicks, levelPicks, levelUps, movePicks, optimize, phaseOpts, starPicks, vitaminChoices, vitaminSlots,
} from '../../src/engine/optimizer'
import type { OptimizeRequest } from '../../src/engine/optimizer'
import { handleMessage } from '../../src/engine/optimizer.worker'
import type { WorkerState } from '../../src/engine/optimizer.worker'
import { evaluate, phasedRun } from '../../src/engine/objectives'
import { planPhases } from '../../src/engine/phases'
import type { Build, GameData, Objective } from '../../src/engine/types'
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

  test('mosse limitate dalle scelte di livello: ognuna al suo livello, la mossa al livello L costa L scelte', () => {
    // livello 40: 39 scelte; 4 mosse al livello 8 = 3 + 4 × 7 = 31, 5 mosse = 39
    expect(levelUps(40)).toBe(39)
    expect(movePicks(1)).toBe(7)
    expect(movePicks(4)).toBe(31)
    // la mossa iniziale è gratis al livello 1; ogni altra costa la carta "nuova mossa" + i miglioramenti
    expect(levelPicks([1])).toBe(0)
    expect(levelPicks([8, 1, 3])).toBe(11)
    for (const o of ['survival', 'speed', 'damage'] as const) {
      for (const level of [2, 10, 20, 40]) {
        const b = optimize(data, { ...req, objective: o, level, beamWidth: 20 }).build
        expect(buildPicks(b), `${o} ${level}`).toBeLessThanOrEqual(levelUps(level))
        for (const n of Object.values(b.moveLevels ?? {})) { expect(n).toBeGreaterThanOrEqual(1); expect(n).toBeLessThan(8) }
        for (const k of Object.keys(b.moveLevels ?? {})) expect(b.moves).toContain(k)
      }
    }
    // livello 1: nessuna scelta, solo la mossa iniziale al livello 1
    const one = optimize(data, { ...req, level: 1, beamWidth: 20 }).build
    expect(one.moves.length).toBe(1)
    expect(one.moveLevels).toEqual({ [one.moves[0]]: 1 })
  })

  test('4° slot con Laboratorio: al più 4 slot, mai peggio che con 3', () => {
    const o = optimize(data, { ...req, fourthSlot: true })
    expect(usedSlots(o.build)).toBeLessThanOrEqual(4)
    expect(o.score.total).toBeGreaterThanOrEqual(r.score.total - 1e-9)
  })

  test('scelte di livello: mosse, ★ delle fusioni e vitamine nello stesso budget', () => {
    for (const o of ['survival', 'speed', 'damage'] as const) {
      for (const level of [20, 40, 50]) {
        const b = optimize(data, { ...req, objective: o, level, fourthSlot: true, beamWidth: 40 }).build
        const vit = Object.values(b.vitamins).reduce((a, n) => a + n, 0)
        expect(buildPicks(b), `${o} ${level}`).toBe(movePicks(0) + levelPicks(b.moves.map(k => b.moveLevels?.[k] ?? 8)) + starPicks(b.fusionStars) + vit)
        expect(buildPicks(b), `${o} ${level}`).toBeLessThanOrEqual(levelUps(level))
        // le mosse delle Unioni sono al livello massimo (Macchina di Bill)
        for (const k of b.unions.flat()) expect(b.moveLevels?.[k]).toBeUndefined()
        for (const n of Object.values(b.fusionStars ?? {})) { expect(n).toBeGreaterThanOrEqual(2); expect(n).toBeLessThanOrEqual(5) }
        for (const k of Object.keys(b.fusionStars ?? {})) expect(b.unions.map(u => u.join('+'))).toContain(k)
      }
    }
    // i ★ sono una scelta: con la fusione nella build l'ottimizzatore li compra quando rendono
    expect(r.build.unions.length).toBeGreaterThan(0)
    expect(starPicks(r.build.fusionStars)).toBeGreaterThan(0)
  }, 30000)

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
        expect(levels.reduce((a, n) => a + n, 0)).toBeLessThanOrEqual(levelUps(50) - buildPicks({ ...b, vitamins: {} }))
        expect(levels.reduce((a, n) => a + n, 0)).toBeLessThanOrEqual(vitaminSlots(data, labMax) * VITAMIN_MAX_LEVEL)
      }
    }
    expect(vitaminSlots(data, false)).toBe(3)
    expect(vitaminSlots(data, true)).toBe(5)
    expect(Object.keys(r.build.vitamins).length).toBeGreaterThan(0)
  }, 30000)

  test('obiettivi: Speedrun premia il DPS sui boss (non la velocità), KO l\'area (build diverse)', () => {
    const speed = optimize(data, { ...req, objective: 'speed' }).build
    const damage = optimize(data, { ...req, objective: 'damage' }).build
    expect(speed).not.toEqual(damage)
    // la corsa è la somma delle lotte con i boss: conta il danno a élite e jefes, il tragitto non è valutato
    expect(speed.items['expert-belt']).toBeGreaterThan(0)
    expect(speed.items['quick-powder']).toBeUndefined()
    expect(damage.items['wide-lens']).toBeGreaterThan(0)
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
    // Machop con una sola mossa apprendibile: un solo insieme possibile.
    const one: GameData = { ...data, mons: data.mons.map(m => (m.key === 'machop' ? { ...m, learnable: ['karate-chop'] } : m)) }
    const m = optimize(one, { ...req, monKey: 'machop' })
    expect(m.build.moves).toEqual(['karate-chop'])
    expect(m.alternatives).toEqual([])
  })

  describe('meno mosse + vitamine (regressione: le mosse non vincono sempre)', () => {
    /** Riempie golosamente i livelli di vitamina rimasti (come la verifica della revisione). */
    const fill = (d: GameData, b: Build, o: Objective, labMax = false): Build => {
      const out: Build = { ...b, vitamins: { ...b.vitamins } }
      const budget = Math.min(vitaminSlots(d, labMax) * VITAMIN_MAX_LEVEL, levelUps(b.level) - buildPicks({ ...b, vitamins: {} }))
      const used = () => Object.values(out.vitamins).reduce((a, n) => a + n, 0)
      while (used() < budget) {
        let best: string | null = null, bs = -Infinity
        for (const v of vitaminChoices(d)) {
          const have = out.vitamins[v.key] ?? 0
          if (have >= VITAMIN_MAX_LEVEL || (!have && Object.keys(out.vitamins).length >= vitaminSlots(d, labMax))) continue
          const t = evaluate({ ...out, vitamins: { ...out.vitamins, [v.key]: have + 1 } }, d, o).total
          if (t > bs) { bs = t; best = v.key }
        }
        if (!best) break
        out.vitamins[best] = (out.vitamins[best] ?? 0) + 1
      }
      return out
    }
    // Fixture modificata (numeri inventati): Placaje, Mordisco e le fusioni quasi senza danno, quindi le 8 scelte
    // di livello di ogni mossa in più valgono di più come livelli di vitamina.
    const strong: GameData = {
      ...data,
      moves: data.moves.map(m => (m.key === 'tackle' || m.key === 'bite' ? { ...m, dmg: 0.01 } : m)),
      fusions: data.fusions.map(f => ({ ...f, power: 0.001 })),
    }

    test('con 3 slot e 39 scelte vince una build con meno mosse e più vitamine', () => {
      const o = optimize(strong, { ...req, monKey: 'machop' })
      // solo Golpe Kárate sale di livello; le vitamine sono tutte al massimo (3 slot × 10) e le scelte che
      // avanzano possono solo imparare le altre mosse al livello 1
      expect(o.build.moves.filter(k => (o.build.moveLevels?.[k] ?? 8) > 1)).toEqual(['karate-chop'])
      expect(Object.values(o.build.vitamins).reduce((a, n) => a + n, 0)).toBe(3 * VITAMIN_MAX_LEVEL)
      expect(o.build.unions).toEqual([])
      // la build con tutte le mosse al massimo e le vitamine riempite dopo è peggiore
      const all = fill(strong, { ...o.build, moves: ['bite', 'karate-chop', 'tackle'], moveLevels: undefined, unions: [], vitamins: {} }, 'damage')
      expect(o.score.total).toBeGreaterThan(evaluate(all, strong, 'damage').total)
    })

    test('una 3ª o 4ª mossa a livello basso vince quando rende più delle stesse scelte in vitamine (fixture normale)', () => {
      const cases = [['machop', 'survival', false], ['bulbasaur', 'damage', true], ['bulbasaur', 'survival', false]] as const
      for (const [monKey, objective, fourthSlot] of cases) {
        const o = optimize(data, { ...req, monKey, objective, fourthSlot })
        const low = Object.entries(o.build.moveLevels ?? {})
        expect(low.length, monKey).toBeGreaterThan(0)
        expect(o.build.moves.length, monKey).toBeGreaterThanOrEqual(3)
        for (const [k, lv] of low) {
          expect(lv).toBeLessThan(8)
          // senza quella mossa le sue `lv` scelte vanno alle vitamine (riempite golosamente): peggio
          const { [k]: _gone, ...moveLevels } = o.build.moveLevels!
          const without = fill(data, { ...o.build, moves: o.build.moves.filter(x => x !== k), moveLevels }, objective)
          expect(buildPicks(without)).toBeLessThanOrEqual(levelUps(40))
          expect(o.score.total, `${monKey} ${k}`).toBeGreaterThan(evaluate(without, data, objective).total)
          // e nemmeno la stessa mossa al livello massimo (togliendo livelli di vitamina) fa meglio
          const full = { ...o.build, moveLevels, vitamins: { ...o.build.vitamins } }
          let over = buildPicks(full) - levelUps(40)
          for (const v of Object.keys(full.vitamins).sort()) { const t = Math.min(over, full.vitamins[v]); full.vitamins[v] -= t; over -= t }
          if (over <= 0) expect(o.score.total, `${monKey} ${k} al livello 8`).toBeGreaterThanOrEqual(evaluate(full, data, objective).total)
        }
      }
    })

    test('nessuna build "tutte le mosse + vitamine riempite" batte optimize() (verifica della revisione)', () => {
      for (const objective of ['survival', 'speed', 'damage'] as const) {
        for (const level of [40, 50]) {
          const o = optimize(data, { ...req, objective, level, fourthSlot: true })
          for (const a of o.alternatives) {
            const filled = fill(data, { ...a.build, vitamins: {} }, objective)
            expect(evaluate(filled, data, objective).total, `${objective} ${level}`).toBeLessThanOrEqual(o.score.total + 1e-9)
          }
          // 4 mosse senza Unioni (il caso della revisione), vitamine riempite
          const learn = data.mons.find(m => m.key === 'bulbasaur')!.learnable
          for (const moves of [learn.slice(0, 4), learn.slice(1, 5), learn.slice(2, 6)]) {
            const filled = fill(data, { ...o.build, moves: [...moves].sort(), unions: [], vitamins: {}, fusionStars: undefined }, objective)
            expect(evaluate(filled, data, objective).total, `${objective} ${level} ${moves}`).toBeLessThanOrEqual(o.score.total + 1e-9)
          }
        }
      }
    }, 15000) // 6 ottimizzazioni con molte valutazioni: tempo largo sotto carico (non è il limite di scala)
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
    for (const s of rr.steps) expect(s.why).toMatch(/punteggio KO/)
    for (const s of rr.steps.filter(x => x.kind === 'vitamin')) expect(s.why).toMatch(/^\d+ livell(o|i) di .+ \(rarità comune\) · /)
    for (const s of rr.steps.filter(x => x.kind === 'item')) expect(s.why).toMatch(/^\d+ cop(ia|ie) · /)
  })

  describe('passi: effetti non valutati mai mostrati come 0', () => {
    const surv = optimize(data, { ...req, objective: 'survival', ownedItems: ['rage-candy-bar'] })
    const step = (kind: string, key: string) => surv.steps.find(s => s.kind === kind && s.key === key)!

    test('del tutto non valutato → "non valutato: <motivo>", senza percentuale', () => {
      // strumento inventato con solo effetti condizionali (nessun mod, nessun effetto speciale)
      const d: GameData = { ...data, items: [...data.items, { key: 'mistero', name: 'Misterio', desc: 'Efecto condicional.', rarity: 1, mods: [], max: 1 }] }
      const r = optimize(d, { ...req, objective: 'survival', ownedItems: ['mistero'], beamWidth: 20 })
      const reason = r.score.unmodeled.find(u => u.source === 'mistero')!.reason
      const s = r.steps.find(x => x.kind === 'item' && x.key === 'mistero')!
      expect(s.why).toBe(`1 copia · già posseduto · non valutato: ${reason}`)
      expect(s.why).not.toMatch(/%/)
    })

    test('Caramelo Furia fuori da KO: valutato coi PS simulati, marcato "(stima)", nessuna parte non valutata', () => {
      expect(surv.score.unmodeled.some(u => u.source === 'rage-candy-bar')).toBe(false)
      expect(step('item', 'rage-candy-bar').why).toMatch(/^1 copia · già posseduto · [+−][\d,]+% punteggio Sopravvivenza \(stima\)$/)
    })

    test('Reliquia con passiva parametrica → percentuale della parte modellata + "parte non valutata"', () => {
      expect(surv.build.relics).toContain('ancient-amber')
      const reason = surv.score.unmodeled.find(u => u.source === 'ancient-amber')!.reason
      expect(step('relic', 'ancient-amber').why).toMatch(/^\+[\d,]+% punteggio Sopravvivenza · parte non valutata \(/)
      expect(step('relic', 'ancient-amber').why).toContain(`parte non valutata (${reason})`)
    })

    test('Unione → fusione con la formula del gioco: ★ comprati e solo la stima dei miglioramenti a caso', () => {
      expect(surv.build.unions.length).toBeGreaterThan(0)
      const [a, b] = surv.build.unions[0]
      const st = surv.build.fusionStars?.[`${a}+${b}`] ?? 1
      const prefix = st > 1 ? `★${st} \\(${st - 1} scelt[ae] di livello\\) · ` : ''
      expect(step('union', `${a}+${b}`).why).toMatch(new RegExp(`^${prefix}\\+[\\d,]+% punteggio Sopravvivenza \\(stima\\)$`))
    })

    test('elementi interamente modellati: nessuna nota', () => {
      for (const s of surv.steps.filter(x => x.kind === 'move' || x.kind === 'vitamin')) expect(s.why).not.toMatch(/non valutat/)
    })
  })

  describe('candidati esclusi perché non valutabili: elencati, mai scartati in silenzio', () => {
    const surv = optimize(data, { ...req, objective: 'survival' })
    const reasonOf = (res: typeof surv, k: string) => res.excluded.filter(u => u.source === k).map(u => u.reason)

    test('strumento condizionale fuori dal suo obiettivo e Reliquie con passiva non modellata', () => {
      // Caramelo Furia ora è valutato (PS simulati) in ogni modalità: mai escluso come non valutabile
      expect(reasonOf(surv, 'rage-candy-bar')).toEqual([])
      expect(surv.build.relics).not.toContain('ember-core')
      expect(reasonOf(surv, 'ember-core')).toEqual(['Reliquia senza effetti noti: non valutata'])
      expect(surv.build.relics).not.toContain('lucky-coin')
      expect(reasonOf(surv, 'lucky-coin')).toEqual(['passiva della reliquia non modellata'])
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
    expect(s.why).toMatch(/^1 copia · già posseduto · [+−][\d,]+% punteggio KO \(stima\)$/)
    // mosse: "(stima)" solo per il valore atteso dei miglioramenti a caso (estimatedSources)
    for (const x of dmg.steps.filter(y => y.kind === 'move')) expect(x.why.includes('(stima)')).toBe(dmg.score.estimatedSources.includes(x.key))
    const noArch = optimize({ ...data, archetypes: undefined }, { ...req, ownedItems: ['rage-candy-bar'], beamWidth: 20 })
    // senza archetipi restano «(stima)» solo le mosse con stati (coperture attese, runtime.ts)
    for (const x of noArch.steps.filter(y => y.kind === 'move')) expect(x.why.includes('(stima)')).toBe(noArch.score.estimatedSources.includes(x.key))
  })

  test('KO e Sopravvivenza: il punteggio è quello della partita a fasi della build scelta (Inizio, Metà, Fine)', () => {
    for (const objective of ['damage', 'survival'] as const) {
      const q = { ...req, objective, map: 'prato' }
      const res = optimize(data, q)
      const ph = planPhases(data, res.build, objective, MOVE_SLOTS, MAX_ITEM_COPIES, phaseOpts(data, q, MOVE_SLOTS))
      const p = phasedRun(res.build, ph.builds.slice(0, 2), data, objective)
      const valid = objective !== 'survival' || ph.phases.slice(0, 2).every(x => x.survives)
      if (objective === 'damage') expect(p).not.toBeNull()
      if (p && valid) expect(res.score.total).toBeCloseTo(p.total, 9)
      else expect(res.score.total).toBeCloseTo(evaluate(res.build, data, objective).total, 9)
    }
  }, 30000) // due ottimizzazioni con elementi della mappa e fasi ricalcolate: tempo largo sotto carico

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

  test('scala: 4 slot, < 2500 ms', () => {
    const t = performance.now()
    const out = optimize(scale, { monKey: 'scale-mon', objective: 'damage', level: 40, fourthSlot: true })
    const ms = performance.now() - t
    console.info(`[prestazioni] scala, 4 slot, damage: ${ms.toFixed(0)} ms`)
    expect(ms).toBeLessThan(2500) // da sola circa 1,2 s; con tutta la suite in parallelo fino a 1,8 s
    expect(usedSlots(out.build)).toBe(4)
    expect(totalCopies(out.build)).toBeLessThanOrEqual(6)
    expect(out.alternatives.length).toBe(2)
  })

  test('il vincitore non è mai peggiore delle alternative (anche quando sono completate a parte)', () => {
    for (const objective of ['survival', 'speed', 'damage'] as const) {
      const out = optimize(scale, { monKey: 'mon-7', objective, level: 40, fourthSlot: true })
      for (const a of out.alternatives) expect(a.score.total).toBeLessThanOrEqual(out.score.total)
    }
  }, 30000)
})

describe('Laboratorio e mappa nella richiesta', () => {
  test('labMax sblocca la 4ª mossa e passa mappa e Laboratorio alla build', () => {
    const r = optimize(data, { ...req, labMax: true, map: 'prato', beamWidth: 20 })
    expect(r.build.labMax).toBe(true)
    expect(r.build.map).toBe('prato')
    expect(usedSlots(r.build)).toBeLessThanOrEqual(4)
    // la 4ª mossa è possibile, non obbligatoria: non peggiora mai. Con Speedrun: in KO sulla fixture tutte e due
    // uccidono tutti i nemici apparsi (KO al tetto) e conta solo lo spareggio sui PS effettivi.
    const four = optimize(data, { ...req, objective: 'speed', labMax: true, map: 'prato', beamWidth: 20 })
    const three = optimize(data, { ...req, objective: 'speed', map: 'prato', beamWidth: 20 })
    expect(four.score.total).toBeGreaterThan(three.score.total)
  }, 30000) // tre ottimizzazioni a fascio 20: tempo largo sotto carico
})
