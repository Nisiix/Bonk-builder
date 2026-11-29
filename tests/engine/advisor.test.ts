import { describe, test, expect } from 'vitest'
import { adviseOffer } from '../../src/engine/advisor'
import type { Offer } from '../../src/engine/advisor'
import { VITAMIN_MAX_LEVEL, vitaminLevelBudget } from '../../src/engine/optimizer'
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
    expect(r.why).toContain('punteggio KO')
  })
  test('vitamine (tabella del gioco): sconosciuta, slot pieni, livello massimo, livelli esauriti, disponibile', () => {
    expect(one(b, { kind: 'vitamin', key: 'zzz' })).toMatchObject({ available: false, reason: expect.stringContaining('sconosciuta') })
    // 3 slot senza Laboratorio
    const three = { ...b, vitamins: { protein: 1, iron: 1, 'hp-up': 1 } }
    expect(one(three, { kind: 'vitamin', key: 'calcium' })).toMatchObject({ available: false, reason: 'slot vitamine pieni (3)' })
    expect(one(three, { kind: 'vitamin', key: 'protein' }).available).toBe(true)
    // con il Laboratorio al massimo (slot-vit 2) → 5 slot
    expect(one({ ...three, labMax: true }, { kind: 'vitamin', key: 'calcium' }).available).toBe(true)
    expect(one({ ...b, vitamins: { protein: VITAMIN_MAX_LEVEL } }, { kind: 'vitamin', key: 'protein' }))
      .toMatchObject({ available: false, reason: expect.stringContaining('livello massimo') })
    // livello 40 con 2 mosse al massimo: 39 scelte − (1 + 2 × 7) = 24 livelli di vitamina
    expect(vitaminLevelBudget(40, 2, 3)).toBe(24)
    const spent = { ...b, vitamins: { protein: 10, iron: 10, 'hp-up': 4 } }
    expect(one(spent, { kind: 'vitamin', key: 'hp-up' })).toMatchObject({ available: false, reason: expect.stringContaining('livelli esauriti') })
    const ok = one(b, { kind: 'vitamin', key: 'protein' })
    expect(ok.available).toBe(true)
    expect(ok.gain).toBeGreaterThan(0)
    expect(ok.why).toMatch(/\(rarità comune\)$/)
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
    expect(r[0].why).toMatch(/^\+\d+(,\d)?% punteggio KO/)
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
  test('Unione: fusione valutata con la formula del gioco (niente "fusione stimata", niente parte non valutata)', () => {
    const r = one(b, { kind: 'union', key: 'tackle+razor-leaf' })
    expect(r.why).not.toContain('parte non valutata')
    expect(r.why).not.toContain('fusione stimata')
    // i ★ e i livelli pescano miglioramenti a caso: valore atteso → "(stima)"
    expect(r.why).toContain('(stima)')
  })
  test('Unione che ripeterebbe una fusione già creata: motivo del gioco (la glitch invece si ripete)', () => {
    // vine-2: copia di Látigo Cepa fuori dalla firma → Planta + Planta = fusione di tipo, come razor-leaf + vine-whip
    const d = { ...data, moves: [...data.moves, { ...data.moves.find(m => m.key === 'vine-whip')!, key: 'vine-2' }] }
    const cur: Build = { ...b, moves: ['razor-leaf', 'vine-whip', 'vine-2', 'solar-beam'], unions: [['razor-leaf', 'vine-whip']] }
    const r = adviseOffer(d, cur, [{ kind: 'union', key: 'vine-2+solar-beam' }], 'damage', true)[0]
    expect(r.why).toBe('non valutato: fusione già creata: il gioco non la ripete')
    const gl: Build = { ...b, moves: ['tackle', 'razor-leaf', 'quick-attack', 'bite'], unions: [['tackle', 'razor-leaf']] }
    expect(adviseOffer(data, gl, [{ kind: 'union', key: 'quick-attack+bite' }], 'damage', true)[0].why).not.toContain('già creata')
  })
  test('effetto speciale con costante provvisoria: "(stima)"', () => {
    const r = one(b, { kind: 'item', key: 'rage-candy-bar' })
    // Caramelo Furia: bonus dai PS simulati (runtime.ts), segno qualunque (a PS pieni resta il ×1,1 danno subito)
    expect(r.why).toMatch(/^[+−][\d,]+% punteggio KO \(stima\)$/)
    expect(one(b, { kind: 'item', key: 'muscle-band' }).why).not.toContain('(stima)')
  })
  test('Reliquia con sola passiva non modellata: "non valutato", guadagno nullo', () => {
    const r = one(b, { kind: 'relic', key: 'lucky-coin' })
    expect(r.why).toBe('non valutato: passiva della reliquia non modellata')
    expect(Math.abs(r.gain)).toBeLessThan(1e-9)
  })
  test('non modifica current', () => {
    const cur: Build = JSON.parse(JSON.stringify({ ...b, unions: [], vitamins: { protein: 1 } }))
    const snap = JSON.stringify(cur)
    adviseOffer(data, cur, [{ kind: 'move', key: 'vine-whip' }, { kind: 'item', key: 'muscle-band' }, { kind: 'union', key: 'tackle+razor-leaf' }, { kind: 'vitamin', key: 'iron' }, { kind: 'relic', key: 'moon-shard' }], 'damage', false)
    expect(JSON.stringify(cur)).toBe(snap)
  })
})
