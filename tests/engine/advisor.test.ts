import { describe, test, expect } from 'vitest'
import { adviseOffer } from '../../src/engine/advisor'
import type { Offer } from '../../src/engine/advisor'
import { VITAMINS, VITAMIN_BUDGET } from '../../src/engine/optimizer'
import { evaluate, scoreTotal } from '../../src/engine/objectives'
import type { Build } from '../../src/engine/types'
import { fixtureData as data } from '../fixtures/game-data.fixture'

const b: Build = { monKey: 'bulbasaur', level: 40, moves: ['tackle', 'razor-leaf'], unions: [], items: { 'oran-berry': 1 }, relics: [], vitamins: {} }
const one = (cur: Build, o: Offer, fourth = false) => adviseOffer(data, cur, [o], 'damage', fourth)[0]

describe('consigliere', () => {
  test('strumento al max → non disponibile', () => {
    const r = adviseOffer(data, { ...b, items: { 'thick-club': 2 } }, [{ kind: 'item', key: 'thick-club' }], 'damage', false)
    expect(r[0]).toMatchObject({ available: false, reason: expect.stringContaining('massimo') })
  })
  test('strumenti: sconosciuto e 6 copie totali', () => {
    expect(one(b, { kind: 'item', key: 'nope' }).available).toBe(false)
    const r = one({ ...b, items: { 'oran-berry': 5, 'quick-powder': 1 } }, { kind: 'item', key: 'muscle-band' })
    expect(r).toMatchObject({ available: false, reason: expect.stringContaining('slot strumenti pieni') })
  })
  test('mossa già posseduta → non disponibile', () =>
    expect(one(b, { kind: 'move', key: 'tackle' })).toMatchObject({ available: false, reason: expect.stringContaining('già posseduta') }))
  test('slot mosse pieni → non disponibile (4° slot lo sblocca)', () => {
    const full = { ...b, moves: ['tackle', 'razor-leaf', 'vine-whip'] }
    const o: Offer = { kind: 'move', key: 'solar-beam' }
    expect(one(full, o)).toMatchObject({ available: false, reason: expect.stringContaining('slot mosse pieni') })
    expect(one(full, o, true).available).toBe(true)
  })
  test('mossa non apprendibile o sconosciuta', () => {
    expect(one(b, { kind: 'move', key: 'bite' })).toMatchObject({ available: false, reason: expect.stringContaining('non apprendibile') })
    expect(one(b, { kind: 'move', key: 'zzz' }).available).toBe(false)
  })
  test('Reliquie: sconosciuta, già posseduta, piene', () => {
    expect(one(b, { kind: 'relic', key: 'zzz' }).available).toBe(false)
    expect(one({ ...b, relics: ['lucky-coin'] }, { kind: 'relic', key: 'lucky-coin' }).available).toBe(false)
    expect(one({ ...b, relics: ['lucky-coin', 'moon-shard', 'ember-core'] }, { kind: 'relic', key: 'ancient-amber' }).available).toBe(false)
    expect(one(b, { kind: 'relic', key: 'moon-shard' }).available).toBe(true)
  })
  test('Unioni: non valide', () => {
    for (const key of ['tackle', 'tackle+tackle', 'tackle+vine-whip', '+', 'a+b+c'])
      expect(one(b, { kind: 'union', key }).available).toBe(false)
    const u = { ...b, moves: ['tackle', 'razor-leaf', 'vine-whip'], unions: [['tackle', 'razor-leaf']] as [string, string][] }
    expect(one(u, { kind: 'union', key: 'razor-leaf+vine-whip' }).available).toBe(false)
  })
  test('Unione disponibile: guadagno = differenza di punteggio', () => {
    const r = one(b, { kind: 'union', key: 'tackle+razor-leaf' })
    expect(r.available).toBe(true)
    const after = { ...b, unions: [['tackle', 'razor-leaf']] as [string, string][] }
    expect(r.gain).toBeCloseTo(scoreTotal(after, data, 'damage') - scoreTotal(b, data, 'damage'), 12)
    expect(r.why).toContain('punteggio Danno massimo')
  })
  test('vitamine: sconosciuta, budget esaurito, disponibile', () => {
    expect(one(b, { kind: 'vitamin', key: 'zzz' }).available).toBe(false)
    const v = VITAMINS[0]
    const spent = { ...b, vitamins: { [v.stat]: v.amount * VITAMIN_BUDGET } }
    expect(one(spent, { kind: 'vitamin', key: v.key }).available).toBe(false)
    const ok = one(b, { kind: 'vitamin', key: 'protein' })
    expect(ok.available).toBe(true)
    expect(one(b, { kind: 'vitamin', key: 'physical' }).gain).toBe(ok.gain)
  })
  test('ordinamento per guadagno, non disponibili in fondo', () => {
    const offers: Offer[] = [
      { kind: 'move', key: 'tackle' }, { kind: 'item', key: 'muscle-band' }, { kind: 'item', key: 'oran-berry' },
      { kind: 'relic', key: 'moon-shard' }, { kind: 'move', key: 'vine-whip' },
    ]
    const r = adviseOffer(data, b, offers, 'damage', false)
    const av = r.filter(x => x.available)
    for (let i = 1; i < av.length; i++) expect(av[i - 1].gain).toBeGreaterThanOrEqual(av[i].gain)
    expect(r.slice(av.length).every(x => !x.available)).toBe(true)
    expect(r[r.length - 1].offer.key).toBe('tackle')
    expect(av.length).toBe(4)
  })
  test('why in italiano non vuoto', () => {
    const r = adviseOffer(data, b, [{ kind: 'item', key: 'muscle-band' }, { kind: 'move', key: 'tackle' }], 'damage', false)
    for (const x of r) expect(x.why.length).toBeGreaterThan(0)
    expect(r[0].why).toMatch(/^\+\d+(,\d)?% punteggio Danno massimo/)
  })
  test('effetto non modellato: "non valutato"', () => {
    const r = one(b, { kind: 'relic', key: 'ember-core' })
    const reasons = evaluate({ ...b, relics: ['ember-core'] }, data, 'damage').unmodeled.filter(u => u.source === 'ember-core')
    expect(reasons.length).toBeGreaterThan(0)
    expect(r.available).toBe(true)
    expect(r.why).toContain('non valutato')
    expect(r.why).toContain(reasons[0].reason)
  })
    test('effetto parzialmente non modellato: percentuale + parte non valutata', () => {
    const r = one(b, { kind: 'relic', key: 'ancient-amber' })
    expect(r.why).toMatch(/^[+−]\d/)
    expect(r.why).toContain('parte non valutata')
  })
test('Unione: parte non valutata accodata', () => {
    expect(one(b, { kind: 'union', key: 'tackle+razor-leaf' }).why).toContain('parte non valutata')
  })
  test('effetto speciale con costante provvisoria: "(stima)"', () => {
    const r = one(b, { kind: 'item', key: 'rage-candy-bar' })
    expect(r.why).toMatch(/^\+[\d,]+% punteggio Danno massimo \(stima\)$/)
    expect(one(b, { kind: 'item', key: 'muscle-band' }).why).not.toContain('(stima)')
  })
  test('Reliquia con sola passiva non modellata: "non valutato", guadagno nullo', () => {
    const r = one(b, { kind: 'relic', key: 'lucky-coin' })
    expect(r.why).toBe('non valutato: passiva della reliquia non modellata')
    expect(Math.abs(r.gain)).toBeLessThan(1e-9)
  })
  test('non modifica current', () => {
    const cur: Build = JSON.parse(JSON.stringify({ ...b, unions: [], vitamins: { physical: 0.05 } }))
    const snap = JSON.stringify(cur)
    adviseOffer(data, cur, [{ kind: 'move', key: 'vine-whip' }, { kind: 'item', key: 'muscle-band' }, { kind: 'union', key: 'tackle+razor-leaf' }, { kind: 'vitamin', key: 'iron' }, { kind: 'relic', key: 'moon-shard' }], 'damage', false)
    expect(JSON.stringify(cur)).toBe(snap)
  })
})
