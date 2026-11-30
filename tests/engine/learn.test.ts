import { describe, test, expect } from 'vitest'
import { KIT_LEVELS, kitOrder, kitStartFor, learnUnlock, learnableAt, leagueOnly, lineUnlocks, moveUnlocks } from '../../src/engine/learn'
import { optimize } from '../../src/engine/optimizer'
import { planPhases } from '../../src/engine/phases'
import type { Build, GameData, Mon } from '../../src/engine/types'
import { fixtureData } from '../fixtures/game-data.fixture'

// Dati sintetici (nomi e livelli inventati): kit del roster e learnset con livelli, una linea e due membri della Lega.
const bulba = fixtureData.mons.find(m => m.key === 'bulbasaur')!
const squirtle = fixtureData.mons.find(m => m.key === 'squirtle')!
const eevee = fixtureData.mons.find(m => m.key === 'eevee')!
const seed: Mon = { ...bulba, key: 'seme', name: 'Seme', kit: ['vine-whip', 'tackle', 'razor-leaf', 'growth'], learnLevels: { 'sludge-bomb': 32, 'leech-seed': 1, 'quick-attack': 36 }, learnable: ['vine-whip', 'tackle', 'razor-leaf', 'growth', 'sludge-bomb', 'leech-seed', 'quick-attack'] }
const tree: Mon = { ...seed, key: 'albero', name: 'Albero', evoFrom: 'seme', evoLevels: [20], learnLevels: { ...seed.learnLevels, 'solar-beam': 1 }, learnable: [...seed.learnable, 'solar-beam'] }
// membri della Lega: uno d'Acqua (nessun tipo in comune), uno Normale e Planta (tipo in comune) con mosse di tipi diversi
const pond: Mon = { ...squirtle, key: 'stagno', kit: ['water-gun', 'bubble', 'bite', 'rain-dance'] }
const meadow: Mon = { ...eevee, key: 'prato-mon', types: ['normal', 'grass'], kit: ['uproar', 'ember', 'quick-attack', 'bite'] }
const data: GameData = { ...fixtureData, mons: [...fixtureData.mons, seed, tree, pond, meadow] }

describe('mosse offerte per livello (gioco)', () => {
  test('learnset: livello d\'apprendimento ≤ livello × 2,6 + 10', () => {
    expect(learnUnlock(1)).toBe(1)
    expect(learnUnlock(12.6)).toBe(1)
    expect(learnUnlock(12.7)).toBe(2)
    expect(learnUnlock(32)).toBe(9) // 8 × 2,6 + 10 = 30,8 < 32 ≤ 33,4
    expect(learnUnlock(36)).toBe(10) // 10 × 2,6 + 10 = 36 esatto (niente errori di arrotondamento)
    expect(learnUnlock(70)).toBe(24)
    const u = moveUnlocks(data, seed, { fullLeague: false })
    expect(u.get('leech-seed')).toBe(1)
    expect(u.get('sludge-bomb')).toBe(9)
    expect(u.get('quick-attack')).toBe(10)
    expect(learnableAt(data, seed, 9, { fullLeague: false })).toContain('sludge-bomb')
    expect(learnableAt(data, seed, 8, { fullLeague: false })).not.toContain('sludge-bomb')
  })
  test('kit: per posizione ai livelli 0, 2, 4, 7; la mossa iniziale va in testa', () => {
    expect(KIT_LEVELS).toEqual([0, 2, 4, 7])
    const u = moveUnlocks(data, seed, { fullLeague: false })
    expect(['vine-whip', 'tackle', 'razor-leaf', 'growth'].map(k => u.get(k))).toEqual([0, 2, 4, 7])
    expect(learnableAt(data, seed, 3, { fullLeague: false }).filter(k => seed.kit!.includes(k))).toEqual(['tackle', 'vine-whip'])
    expect(kitOrder(seed.kit!, 'razor-leaf')).toEqual(['razor-leaf', 'vine-whip', 'tackle', 'growth'])
    const r = moveUnlocks(data, seed, { fullLeague: false, kitStart: 'razor-leaf' })
    expect(['razor-leaf', 'vine-whip', 'tackle', 'growth'].map(k => r.get(k))).toEqual([0, 2, 4, 7])
    // mossa iniziale scelta dal motore: quella del kit della build che arriverebbe più tardi (non clima, potenziamento o trappola)
    expect(kitStartFor(data, seed, ['razor-leaf', 'growth'])).toBe('razor-leaf')
    expect(kitStartFor(data, seed, ['solar-beam'])).toBeUndefined()
  })
  test('linea: le mosse della forma dopo arrivano con l\'evoluzione', () => {
    const u = lineUnlocks(data, tree, { fullLeague: false })
    expect(u.get('solar-beam')).toBe(20)
    expect(u.get('leech-seed')).toBe(1)
    expect(learnableAt(data, tree, 19, { fullLeague: false })).not.toContain('solar-beam')
  })
  test('dati vecchi (senza kit né livelli): tutte le mosse apprendibili da subito, nessuna della Lega', () => {
    expect(learnableAt(fixtureData, bulba, 1)).toEqual([...bulba.learnable].sort())
    expect(leagueOnly(fixtureData, bulba).size).toBe(0)
  })
})

describe('mosse della Lega', () => {
  test('kit degli altri con un tipo in comune; mosse Normali o dei tipi del giocatore; stesso sblocco per posizione', () => {
    const league = leagueOnly(data, seed)
    // il prato (Normale/Planta) ha un tipo in comune: Alboroto (Normale) sì, Ascuas (Fuoco) e Mordisco (Buio) no
    expect(league.has('uproar')).toBe(true)
    expect(league.has('ember')).toBe(false)
    expect(league.has('bite')).toBe(false)
    // lo stagno (Acqua) non ha tipi in comune
    expect(league.has('water-gun')).toBe(false)
    expect(moveUnlocks(data, seed).get('uproar')).toBe(0)
    // mossa già nel learnset: resta il livello più basso tra learnset e Lega
    expect(moveUnlocks(data, seed).get('quick-attack')).toBe(4)
    expect(leagueOnly(data, seed, { fullLeague: false }).size).toBe(0)
  })
  test('passiva «canvas»: tutti i tipi', () => {
    const painter: Mon = { ...seed, key: 'pittore', passive: 'canvas', kit: ['tackle', 'vine-whip', 'razor-leaf', 'growth'] }
    const d2: GameData = { ...data, mons: [...data.mons, painter] }
    const league = leagueOnly(d2, painter)
    expect(['water-gun', 'bubble', 'bite', 'ember', 'uproar'].every(k => league.has(k))).toBe(true)
  })
  test('l\'ottimizzatore usa solo le mosse offerte al livello della build', () => {
    const map = fixtureData.maps![0]!.key
    const r = optimize(data, { monKey: 'seme', objective: 'damage', level: 5, fourthSlot: false, map, beamWidth: 8, profile: 'fast' })
    const offered = new Set(learnableAt(data, seed, 5))
    expect(r.build.moves.every(k => offered.has(k))).toBe(true)
    expect(r.build.moves).not.toContain('sludge-bomb')
  })
})

describe('Hypno: una fase con una mossa che la build dopo non ha', () => {
  test('la fase d\'inizio usa una mossa del kit e la dimentica da Hypno nella zona 2', () => {
    const map = fixtureData.maps![0]!.key
    // build finale con mosse del learnset che arrivano tardi (Nv. 31 e 27): all'inizio della partita non ci sono
    const late: Mon = { ...seed, key: 'tardivo', learnLevels: { 'sludge-bomb': 90, 'leech-seed': 80 } }
    const d3: GameData = { ...data, mons: [...data.mons, late] }
    const final: Build = { monKey: 'tardivo', level: 40, map, moves: ['sludge-bomb', 'leech-seed'], unions: [], items: {}, relics: [], vitamins: {} }
    const { phases } = planPhases(d3, final, 'damage', 3, 6, { fullLeague: false })
    expect(phases).toHaveLength(3)
    // una fase prima della finale usa una mossa del kit e la dimentica da Hypno nella zona dopo
    const i = phases.findIndex(p => p.hypno)
    expect(i).toBeGreaterThanOrEqual(0)
    expect(i).toBeLessThan(2)
    const ini = phases[i]!
    expect(ini.level).toBeLessThan(27)
    expect(ini.moves.map(m => m.key)).toContain(ini.hypno)
    expect(final.moves).not.toContain(ini.hypno)
    expect(ini.notes.some(n => n.includes('da Hypno') && n.includes(`zona ${i + 2}`))).toBe(true)
    // la fase dopo non ha più la mossa dimenticata
    expect(phases[i + 1]!.moves.map(m => m.key)).not.toContain(ini.hypno)
    // ogni mossa di ogni fase è offerta al livello della fase
    const u = lineUnlocks(d3, late, { fullLeague: false })
    for (const p of phases.slice(0, 2)) for (const m of p.moves) expect(u.get(m.key)!).toBeLessThanOrEqual(p.level)
    // senza Hypno (ordine delle candidate dell'ottimizzatore): nessuna mossa da dimenticare
    const plain = planPhases(d3, final, 'damage', 3, 6, { fullLeague: false, hypno: false }).phases
    expect(plain.every(p => !p.hypno && !p.notes.some(n => n.includes('da Hypno')))).toBe(true)
  })
})

describe('ricerca con la Lega ridotta (leagueSearch: \'fast\', Round 14)', () => {
  test('build valida con le mosse offerte al livello, anche in Sopravvivenza', () => {
    const map = fixtureData.maps![0]!.key
    for (const objective of ['damage', 'survival'] as const) {
      const r = optimize(data, { monKey: 'seme', objective, level: 12, fourthSlot: false, map, beamWidth: 8, profile: 'fast', leagueSearch: 'fast' })
      const offered = new Set(learnableAt(data, seed, 12))
      expect(r.build.moves.length).toBeGreaterThan(0)
      expect(r.build.moves.every(k => offered.has(k))).toBe(true)
    }
  })
})
