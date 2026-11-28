import { describe, test, expect } from 'vitest'
import {
  isMapDef, isMapList, isLabUpgrade, isLabList,
  isMoveDef, isFusionDef, isItemDef, isRelicDef, isMon, isPassiveMap, isDict, isTypeChart,
  isStatsFn, isClassFn, isFusionResolver, findBaseStats, withBase, monTypes,
  isSpeciesList, isLearnsetMap, isAbilityMap, isDexMoveList, isItemInfoMap, isTypeTable, typeTableToChart, isLocaleBundle,
  isRosterEntry, isSeasonConfig, statsCallArgs, isVitaminDef, isFormList, isSpeciesExtraMap, findPassiveSpeciesRules, isArchetypeTable,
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

// Forme reali (ricognizione del 28/11/2026 su v0.10.42), riprodotte con oggetti sintetici
describe('forme reali: reliquie, strumenti, passive', () => {
  const relic = { key: 'r-1', rarity: 0, name: 'Reliquia', mods: [{ stat: 'damage', mul: 1.05 }], passive: 'Nome Passiva', desc: 'Effetto', v: { elite: 0.1 } }
  test('reliquia con passive stringa, desc e parametri in v', () => expect(isRelicDef(relic)).toBe(true))
  test('la stessa reliquia non è uno strumento', () => expect(isItemDef(relic)).toBe(false))
  test('reliquia con v vuoto', () => expect(isRelicDef({ ...relic, v: {} })).toBe(true))
  test('reliquia con v non numerico scartata', () => expect(isRelicDef({ ...relic, v: { a: {} } })).toBe(false))
  test('strumento con tags e senza max', () => expect(isItemDef({ key: 'it-1', rarity: 0, desc: 'x', mods: [{ stat: 'damage', mul: 1.03 }], tags: ['type:fire'] })).toBe(true))
  test('un Pokémon del roster con passive stringa non è uno strumento', () => expect(isItemDef({ key: 'x', rarity: 0, desc: 'x', mods: [], passive: 'p' })).toBe(false))
  const named = (n: string) => ({ name: n, desc: 'd', mods: [] })
  test('mappa di passive con alcuni nomi mancanti', () => expect(isPassiveMap({ a: named('A'), b: named('B'), c: { desc: 'd', mods: [] } })).toBe(true))
  test('scarta una mappa con meno di metà nomi', () => expect(isPassiveMap({ a: named('A'), b: { desc: 'd' }, c: { desc: 'd' } })).toBe(false))
  test('scarta una mappa di archetipi (label)', () => expect(isPassiveMap({ a: { label: 'A', desc: 'd', name: 'x' }, b: { label: 'B', desc: 'd', name: 'y' }, c: { label: 'C', desc: 'd', name: 'z' } })).toBe(false))
  test('scarta una mappa di MT (icon)', () => expect(isPassiveMap({ a: { name: 'A', desc: 'd', icon: 'i' }, b: { name: 'B', desc: 'd', icon: 'i' }, c: { name: 'C', desc: 'd', icon: 'i' } })).toBe(false))
})

describe('file di /data/, roster e stagione (forme sintetiche)', () => {
  const base = { hp: 40, atk: 50, def: 45, spa: 60, spd: 55, spe: 50 }
  const species = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, key: `sp-${i + 1}`, name: `Sp ${i + 1}`, types: ['grass'], stats: base, evoFrom: null, abilities: [1] }))
  const many = <T>(f: (i: number) => T) => Object.fromEntries(Array.from({ length: 20 }, (_, i) => [String(i + 1), f(i)]))
  test('isSpeciesList', () => {
    expect(isSpeciesList(species)).toBe(true)
    expect(isSpeciesList(species.slice(0, 5))).toBe(false)
    expect(isSpeciesList(species.map(s => ({ ...s, types: ['laser'] })))).toBe(false)
  })
  test('isLearnsetMap: [id mossa, livello]', () => {
    expect(isLearnsetMap(many(i => [[i + 1, 1], [i + 2, 5]]))).toBe(true)
    expect(isLearnsetMap(many(() => [['tackle', 1]]))).toBe(false)
    expect(isLearnsetMap({ a: [[1, 1]] })).toBe(false)
  })
  test('isAbilityMap e isItemInfoMap non si confondono', () => {
    const abilities = many(i => ({ key: `ab-${i}`, name: `Ab ${i}`, desc: 'd' }))
    const items = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`item-${i}`, { id: i, name: `It ${i}`, desc: 'd', icon: 'x.png' }]))
    expect(isAbilityMap(abilities)).toBe(true); expect(isItemInfoMap(abilities)).toBe(false)
    expect(isItemInfoMap(items)).toBe(true); expect(isAbilityMap(items)).toBe(false)
  })
  test('isDexMoveList: mosse della Pokédex senza arch', () => {
    const dex = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, key: `m-${i}`, name: `M ${i}`, type: 'fire', cls: 'special', power: 40 }))
    expect(isDexMoveList(dex)).toBe(true)
    expect(isDexMoveList(dex.map(m => ({ ...m, arch: 'strike' })))).toBe(false)
  })
  test('isTypeTable e typeTableToChart', () => {
    const types = ['normal', 'fire', 'water', 'grass', 'electric', 'ice', 'fighting', 'poison', 'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy']
    const chart = types.map((a, i) => types.map((d, j) => (a === 'fire' && d === 'grass' ? 2 : i === j ? 0.5 : 1)))
    const table = { types, chart, names: {} }
    expect(isTypeTable(table)).toBe(true)
    expect(isTypeTable({ types, chart: chart.slice(1) })).toBe(false)
    const c = typeTableToChart(table)
    expect(c.fire!.grass).toBe(2); expect(c.water!.water).toBe(0.5); expect(c.grass!.fire).toBe(1)
  })
  test('isLocaleBundle', () => {
    expect(isLocaleBundle({ pokemon: many(i => `Nome ${i}`), types: { fire: 'Fuoco' }, moves: {} })).toBe(true)
    expect(isLocaleBundle({ pokemon: { a: 'x' }, types: {} })).toBe(false)
  })
  test('isRosterEntry e isSeasonConfig', () => {
    expect(isRosterEntry({ id: 1, start: true, passive: 'p', kit: ['a', 'b'], rank: 'common' })).toBe(true)
    expect(isRosterEntry({ id: 1, key: 'x', passive: 'p', kit: ['a'] })).toBe(false)
    expect(isSeasonConfig({ season: 4, name: 'T', maxDex: 251 })).toBe(true)
    expect(isSeasonConfig({ maxDex: 251 })).toBe(false)
  })
  test('statistiche e classe anche con le sole statistiche base (forma reale)', () => {
    // come il gioco: legge e.hp, e.atk… e il terzo argomento (mod) deve essere un oggetto
    const statsFn = (b: typeof base, lvl: number, mods: object) => {
      Object.entries(mods)
      return { maxHp: b.hp * (1 + lvl), regen: 1, armor: b.def, moveSpeed: b.spe / 50 }
    }
    const clsFn = (b: typeof base) => (Math.abs(b.atk - b.spa) < 10 ? null : b.atk > b.spa ? 'physical' : 'special')
    const mon = species[0]
    expect(isStatsFn(statsFn, mon)).toBe(true)
    expect(isClassFn(clsFn, mon)).toBe(true)
    expect(statsCallArgs(mon, 5)[3]).toEqual([base, 5, {}])
  })
})

describe('mappe e Laboratorio', () => {
  const map = { id: 'forest', name: 'Bosque', desc: 'd', size: 360, types: ['grass'], residents: [1, 2], weather: ['clear'] }
  const up = (id: string, stat?: string) => ({ id, name: id, desc: 'd', icon: 'i', max: 3, ...(stat ? { stat, per: 0.1 } : {}) })
  test('isMapDef riconosce la forma e rifiuta tipi o abitanti non validi', () => {
    expect(isMapDef(map)).toBe(true)
    expect(isMapDef({ ...map, types: ['erba'] })).toBe(false)
    expect(isMapDef({ ...map, residents: ['x'] })).toBe(false)
    expect(isMapDef({ ...map, key: 'k' })).toBe(false)
    expect(isMapDef({ ...map, weather: undefined })).toBe(false)
    expect(isMapDef({ ...map, size: undefined, residents: undefined })).toBe(true)
  })
  test('isMapList vuole almeno 4 mappe', () => {
    expect(isMapList([map, map, map, map])).toBe(true)
    expect(isMapList([map, map, map])).toBe(false)
  })
  test('isLabList vuole almeno 8 voci e 3 con statistica', () => {
    const list = [up('a'), up('b'), up('c'), up('d'), up('e'), up('f', 'damage'), up('g', 'maxHp'), up('h', 'armor')]
    expect(list.every(isLabUpgrade)).toBe(true)
    expect(isLabList(list)).toBe(true)
    expect(isLabList(list.slice(0, 7))).toBe(false)
    expect(isLabList(list.map(u => ({ ...u, stat: undefined, per: undefined })))).toBe(false)
    expect(isLabUpgrade({ ...up('x'), rarity: 1 })).toBe(false)
  })
})

// Forme INVENTATE con la stessa struttura dei dati del gioco (nessun codice del gioco).
describe('vitamine, forme e mod per specie', () => {
  const vit = { key: 'protein', name: 'Proteína', icon: 'p', stat: 'physical', per: 0.1, kind: 'mul', desc: 'x' }
  test('isVitaminDef', () => {
    expect(isVitaminDef(vit)).toBe(true)
    expect(isVitaminDef({ ...vit, kind: 'pow' })).toBe(false)
    expect(isVitaminDef({ ...vit, rarity: 1 })).toBe(false) // è uno strumento
    const { icon: _i, ...noIcon } = vit
    expect(isVitaminDef(noIcon)).toBe(false)
  })
  test('isFormList', () => {
    const f = (form: number) => ({ form, member: 1, from: 2, at: 'evo' })
    expect(isFormList([f(1), f(2), f(3)])).toBe(true)
    expect(isFormList([f(1), f(2)])).toBe(false)
    expect(isFormList([f(1), f(2), { form: 3 }])).toBe(false)
  })
  test('isSpeciesExtraMap', () => {
    const e = { desc: 'x', mods: [{ stat: 'special', mul: 1.1 }] }
    expect(isSpeciesExtraMap({ 1: e, 2: e, 3: { ...e, rain: [{ stat: 'damage', mul: 1.2 }] } })).toBe(true)
    expect(isSpeciesExtraMap({ a: e, 2: e, 3: e })).toBe(false)
    expect(isSpeciesExtraMap({ 1: e, 2: e })).toBe(false)
  })
  test('findPassiveSpeciesRules: tabella {passiva: {forms, mods}} e {passiva: id} usata con speciesId', () => {
    const code = 'var Q={"aa-b":{forms:[7,8],mods:[{stat:`armor`,add:2}]},cc:{forms:[9],mods:[{stat:`damage`,mul:1.1}]}},' +
      'Z$={dd:12,ee:13};function f(p,o,n){p.player?.speciesId===Z$[o]&&n.push({stat:`regen`,add:0.5})}'
    expect(findPassiveSpeciesRules(code)).toEqual([
      { passive: 'aa-b', species: [7, 8], mods: [{ stat: 'armor', add: 2 }] },
      { passive: 'cc', species: [9], mods: [{ stat: 'damage', mul: 1.1 }] },
      { passive: 'dd', species: [12], mods: [{ stat: 'regen', add: 0.5 }] },
      { passive: 'ee', species: [13], mods: [{ stat: 'regen', add: 0.5 }] },
    ])
    expect(findPassiveSpeciesRules('var A={x:1,y:2};')).toEqual([])
  })
})

describe('isArchetypeTable', () => {
  const archs = ['strike', 'lob', 'wave', 'nova', 'beam', 'orbit', 'cone', 'dash', 'bolt', 'weather']
  const table = Object.fromEntries(archs.map(k => [k, { dmg: 10, cd: 1, stats: ['dmg', 'cd'] }]))
  test('tabella degli archetipi (almeno 10, chiavi note, liste di statistiche note)', () => expect(isArchetypeTable(table)).toBe(true))
  test('troppo corta, archetipo sconosciuto, statistica sconosciuta o lista vuota: no', () => {
    expect(isArchetypeTable(Object.fromEntries(Object.entries(table).slice(0, 9)))).toBe(false)
    expect(isArchetypeTable({ ...table, laser: { dmg: 1, cd: 1, stats: ['dmg'] } })).toBe(false)
    expect(isArchetypeTable({ ...table, strike: { dmg: 1, cd: 1, stats: ['mana'] } })).toBe(false)
    expect(isArchetypeTable({ ...table, strike: { dmg: 1, cd: 1, stats: [] } })).toBe(false)
    expect(isArchetypeTable([1, 2, 3])).toBe(false)
  })
})
