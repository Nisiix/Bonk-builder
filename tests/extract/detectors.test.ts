import { describe, test, expect } from 'vitest'
import {
  isMoveDef, isFusionDef, isItemDef, isRelicDef, isMon, isPassiveMap, isDict, isTypeChart,
  isStatsFn, isClassFn, isFusionResolver, findBaseStats, withBase, monTypes,
} from '../../scripts/extract/detectors'

// Casi del brief (verbatim)
test('riconosce uno strumento', () => expect(isItemDef({key:'oran-berry',rarity:0,desc:'x',mods:[{stat:'maxHp',add:15}]})).toBe(true));
test('riconosce una fusione firma', () => expect(isFusionDef({key:'fu-1',kind:'signature',moves:['razor-leaf','solar-beam'],type:'grass',cls:'special',cd:3.4,power:1,hits:4.6})).toBe(true));
test('scarta oggetti simili', () => expect(isItemDef({key:'x',rarity:0})).toBe(false));
test('isStatsFn riconosce la funzione delle statistiche', () => {
  const fake = (_m:any,_l:number)=>({maxHp:1,regen:1,armor:1,moveSpeed:1});
  expect(isStatsFn(fake)).toBe(true); expect(isStatsFn(()=>1)).toBe(false);
});

const move = {
  key: 'razor-leaf', name: 'Hoja Afilada', type: 'grass', cls: 'physical', arch: 'strike',
  dmg: 12, cd: 1.2, count: 1, area: 1, speed: 10, dur: 0, pierce: 0, status: null,
  statusChance: 0, drain: 0, critBonus: 0.1, flinch: 0, power: 1,
}

describe('isMoveDef', () => {
  test('accetta una mossa', () => expect(isMoveDef(move)).toBe(true))
  test('scarta senza arch', () => { const { arch: _a, ...m } = move; expect(isMoveDef(m)).toBe(false) })
  test('scarta arch sconosciuto', () => expect(isMoveDef({ ...move, arch: 'laser' })).toBe(false))
  test('scarta tipo sconosciuto', () => expect(isMoveDef({ ...move, type: 'cosmic' })).toBe(false))
  test('scarta cd non numerico', () => expect(isMoveDef({ ...move, cd: '1' })).toBe(false))
  test('scarta una fusione', () => expect(isMoveDef({ key: 'fu-1', kind: 'signature', moves: ['a', 'b'], type: 'grass', cls: 'special', cd: 3, power: 1, hits: 2 })).toBe(false))
  test('scarta valori non oggetto', () => { expect(isMoveDef(null)).toBe(false); expect(isMoveDef('razor-leaf')).toBe(false); expect(isMoveDef([move])).toBe(false) })
})

describe('isFusionDef', () => {
  const fu = { key: 'fu-1', kind: 'signature', moves: ['razor-leaf', 'solar-beam'], type: 'grass', cls: 'special', cd: 3.4, power: 1, hits: 4.6 }
  test('accetta reazione con pair', () => expect(isFusionDef({ key: 're-1', kind: 'reaction', pair: [['grass'], ['fire']], type: 'fire', cls: 'special', cd: 3, power: 1.2, hits: 3 })).toBe(true))
  test('accetta glitch senza mosse', () => expect(isFusionDef({ key: 'gl', kind: 'glitch', type: 'normal', cls: 'physical', cd: 4, power: 0.8, hits: 1 })).toBe(true))
  test('scarta kind sconosciuto', () => expect(isFusionDef({ ...fu, kind: 'mega' })).toBe(false))
  test('scarta firma senza coppia di mosse', () => expect(isFusionDef({ ...fu, moves: ['razor-leaf'] })).toBe(false))
  test('scarta senza hits', () => { const { hits: _h, ...f } = fu; expect(isFusionDef(f)).toBe(false) })
  test('scarta classe sconosciuta', () => expect(isFusionDef({ ...fu, cls: 'status' })).toBe(false))
})

describe('isItemDef', () => {
  test('accetta mods vuoti', () => expect(isItemDef({ key: 'thick-club', rarity: 3, desc: 'x', mods: [], max: 2 })).toBe(true))
  test('scarta rarità fuori 0–4', () => expect(isItemDef({ key: 'x', rarity: 5, desc: 'x', mods: [] })).toBe(false))
  test('scarta mod malformato', () => expect(isItemDef({ key: 'x', rarity: 1, desc: 'x', mods: [{ stat: 'maxHp' }] })).toBe(false))
  test('scarta una reliquia (params)', () => expect(isItemDef({ key: 'x', rarity: 1, desc: 'x', mods: [], params: { a: 1 } })).toBe(false))
  test('scarta max non numerico', () => expect(isItemDef({ key: 'x', rarity: 1, desc: 'x', mods: [], max: 'tanti' })).toBe(false))
})

describe('isRelicDef', () => {
  test('accetta reliquia piatta con params', () => expect(isRelicDef({ key: 'amber', rarity: 2, name: 'Ámbar', mods: [{ stat: 'armor', add: 2 }], passiveName: 'P', passiveDesc: 'D', params: { chance: 0.1 } })).toBe(true))
  test('accetta reliquia con passiva annidata', () => expect(isRelicDef({ key: 'coin', rarity: 1, name: 'Moneda', mods: [], passive: { name: 'P', desc: 'D' } })).toBe(true))
  test('scarta uno strumento', () => expect(isRelicDef({ key: 'oran-berry', rarity: 0, desc: 'x', mods: [] })).toBe(false))
  test('scarta params non numerici', () => expect(isRelicDef({ key: 'x', rarity: 1, mods: [], params: { a: 'b' } })).toBe(false))
})

const monRaw = { key: 'bulbasaur', name: 'Bulbasaur', types: ['grass', 'poison'], base: { hp: 45, atk: 49, def: 49, spa: 65, spd: 65, spe: 45 }, passive: 'photosynthesis', moves: ['razor-leaf'] }

describe('isMon', () => {
  test('accetta un Pokémon', () => expect(isMon(monRaw)).toBe(true))
  test('accetta statistiche con nome diverso e tipi separati', () => expect(isMon({ id: 'squirtle', type: 'water', stats: { hp: 44, atk: 48, def: 65, spa: 50, spd: 64, spe: 43 } })).toBe(true))
  test('scarta senza statistiche', () => { const { base: _b, ...m } = monRaw; expect(isMon(m)).toBe(false) })
  test('scarta tipi sconosciuti', () => expect(isMon({ ...monRaw, types: ['plasma'] })).toBe(false))
  test('scarta più di due tipi', () => expect(isMon({ ...monRaw, types: ['grass', 'poison', 'fire'] })).toBe(false))
  test('findBaseStats / monTypes / withBase', () => {
    expect(findBaseStats({ stats: { hp: 1, atk: 2, def: 3, spa: 4, spd: 5, spe: 6 } })).toEqual({ hp: 1, atk: 2, def: 3, spa: 4, spd: 5, spe: 6 })
    expect(monTypes({ type: 'water', type2: 'ice' })).toEqual(['water', 'ice'])
    const nb = { hp: 9, atk: 9, def: 9, spa: 9, spd: 9, spe: 9 }
    const copy = withBase(monRaw, nb) as typeof monRaw
    expect(copy.base).toEqual(nb); expect(monRaw.base.hp).toBe(45)
  })
})

describe('isPassiveMap', () => {
  const pm = {
    photosynthesis: { name: 'Fotosíntesis', desc: 'cura', mods: [{ stat: 'regen', add: 0.3 }] },
    'torrent-shell': { name: 'Caparazón', desc: 'x', mods: [], tick: () => 0 },
    overgrow: { name: 'Espesura', desc: 'y' },
  }
  test('accetta una mappa di passive', () => expect(isPassiveMap(pm)).toBe(true))
  test('accetta una Map', () => expect(isPassiveMap(new Map(Object.entries(pm)))).toBe(true))
  test('scarta meno di 3 voci', () => expect(isPassiveMap({ a: pm.photosynthesis, b: pm.overgrow })).toBe(false))
  test('scarta una mappa di strumenti', () => expect(isPassiveMap({ a: { name: 'a', desc: 'a', rarity: 0, mods: [] }, b: { name: 'b', desc: 'b', rarity: 0, mods: [] }, c: { name: 'c', desc: 'c', rarity: 0, mods: [] } })).toBe(false))
  test('scarta valori stringa', () => expect(isPassiveMap({ a: 'x', b: 'y', c: 'z' })).toBe(false))
})

describe('isDict', () => {
  const big = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`Texto ${i}`, `Testo ${i}`]))
  test('accetta un dizionario stringa→stringa', () => expect(isDict(big)).toBe(true))
  test('scarta dizionari piccoli', () => expect(isDict({ a: 'b', c: 'd' })).toBe(false))
  test('scarta valori non stringa', () => expect(isDict(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, i])))).toBe(false))
})

describe('isTypeChart', () => {
  const types = ['normal', 'fire', 'water', 'grass', 'electric', 'ice', 'fighting', 'poison', 'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy']
  const chart = Object.fromEntries(types.map(t => [t, t === 'fire' ? { grass: 2, water: 0.5 } : {}]))
  test('accetta una tabella dei tipi', () => expect(isTypeChart(chart)).toBe(true))
  test('scarta tabelle con pochi tipi', () => expect(isTypeChart({ fire: { grass: 2 } })).toBe(false))
  test('scarta valori non numerici', () => expect(isTypeChart({ ...chart, fire: { grass: 'x' } })).toBe(false))
})

describe('isStatsFn', () => {
  test('scarta funzioni che lanciano', () => expect(isStatsFn(() => { throw new Error('x') })).toBe(false))
  test('scarta oggetti incompleti', () => expect(isStatsFn(() => ({ maxHp: 1 }))).toBe(false))
  test('scarta non funzioni', () => expect(isStatsFn({ maxHp: 1, regen: 1, armor: 1, moveSpeed: 1 })).toBe(false))
})

describe('isClassFn', () => {
  const real = (m: { base: Record<string, number> }) => {
    const b = m.base, t = b.hp + b.atk + b.def + b.spa + b.spd + b.spe
    const p = Math.max(0.85, 1.02 + 0.3 * (b.atk / t * 6 - 1)), s = Math.max(0.85, 1.02 + 0.3 * (b.spa / t * 6 - 1))
    return Math.abs(p - s) < 0.05 ? null : p > s ? 'physical' : 'special'
  }
  test('riconosce la funzione di classe', () => expect(isClassFn(real)).toBe(true))
  test('scarta una costante', () => expect(isClassFn(() => 'physical')).toBe(false))
  test('scarta chi non restituisce mai null', () => expect(isClassFn((m: { base: Record<string, number> }) => m.base.atk > m.base.spa ? 'physical' : 'special')).toBe(false))
  test('scarta funzioni che lanciano', () => expect(isClassFn(() => { throw new Error('x') })).toBe(false))
})

describe('isFusionResolver', () => {
  const sig = { key: 'fu-1', kind: 'signature' }
  test('riconosce un risolutore per chiavi', () => expect(isFusionResolver((a: string, b: string) => a === 'razor-leaf' && b === 'solar-beam' ? sig : { key: 'glitch', kind: 'glitch' })).toBe(true))
  test('riconosce un risolutore che restituisce la chiave', () => expect(isFusionResolver((a: { key: string }, b: { key: string }) => (a?.key === 'razor-leaf' && b?.key === 'solar-beam' ? 'fu-1' : null))).toBe(true))
  test('riconosce un risolutore che prende un array', () => expect(isFusionResolver((p: string[]) => (Array.isArray(p) && p[0] === 'razor-leaf' && p[1] === 'solar-beam' ? sig : null))).toBe(true))
  test('scarta chi restituisce sempre glitch', () => expect(isFusionResolver(() => ({ key: 'glitch', kind: 'glitch' }))).toBe(false))
  test('scarta funzioni che lanciano', () => expect(isFusionResolver(() => { throw new Error('x') })).toBe(false))
})
