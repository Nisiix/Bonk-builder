import { describe, test, expect } from 'vitest'
import { walk, extractGameData, checkThresholds, THRESHOLDS, findArmorSnippets } from '../../scripts/extract/extract'
import { FnHandle } from '../../scripts/extract/serve-and-load'
import { gameDataSchema } from '../../src/engine/schema'
import { fixtureData } from '../fixtures/game-data.fixture'
import type { GameData } from '../../src/engine/types'

describe('walk', () => {
  test('visita array, oggetti, Map (valori e chiavi oggetto) e Set con il percorso', () => {
    const k = { kk: 1 }
    const seen: string[] = []
    walk({ a: [{ x: 1 }], m: new Map<unknown, unknown>([['p', { y: 2 }], [k, 'v']]), s: new Set([{ z: 3 }]) }, (v, path) => {
      if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Map) && !(v instanceof Set)) seen.push(path.join('.'))
    })
    expect(seen.sort()).toEqual(['', 'a.0', 'm.<key>', 'm.p', 's.0'].sort())
  })
  test('non ripercorre lo stesso oggetto e si ferma se il visitatore restituisce false', () => {
    const shared = { leaf: { deep: 1 } }
    let count = 0
    walk({ a: shared, b: shared }, v => { if (v === shared) { count++; return false } })
    expect(count).toBe(1)
  })
  test('rispetta la profondità massima', () => {
    const deep = { a: { b: { c: { d: { e: 1 } } } } }
    const paths: string[] = []
    walk(deep, (_v, p) => { paths.push(p.join('.')) }, 2)
    expect(paths).toEqual(['', 'a', 'a.b'])
  })
})

/** Moduli come li restituisce loadModules: dati già "revived", funzioni come FnHandle. */
function fakeModules(): Record<string, Record<string, unknown>> {
  const fh = (id: number, name: string, length = 2) => new FnHandle(id, name, length)
  return {
    'stats-1.js': { a: fh(0, 'a', 3), i: fh(1, 'i', 1), k: ['maxHp', 'regen'] },
    'registry-1.js': {
      f: [
        { key: 'fu-1', kind: 'signature', moves: ['razor-leaf', 'solar-beam'], type: 'grass', cls: 'special', cd: 3.4, power: 1, hits: 4.6, range: 8, status: null, name: 'Rayo Floral' },
        { key: 're-steam', kind: 'reaction', pair: [['water'], ['fire']], type: 'water', cls: 'special', cd: 3, power: 1.2, hits: 2 },
        { key: 're-x', kind: 'reaction', pair: ['water', 'fire'], type: 'fire', cls: 'special', cd: 3, power: 1.2, hits: 2, member: 1 },
        { key: 'glitch', kind: 'glitch', type: 'normal', cls: 'physical', cd: 4, power: 0.7, hits: 1 },
      ],
      p: [
        { key: 'bulbasaur', name: 'Bulbasaur', types: ['grass', 'poison'], base: { hp: 45, atk: 49, def: 49, spa: 65, spd: 65, spe: 45 }, passive: 'photosynthesis', moves: ['razor-leaf', 'solar-beam'] },
        { id: 'squirtle', type: 'water', stats: { hp: 44, atk: 48, def: 65, spa: 50, spd: 64, spe: 43 }, learnset: [{ key: 'water-gun' }] },
      ],
      dup: { again: { key: 'bulbasaur', name: 'Altro', types: ['fire'], base: { hp: 1, atk: 1, def: 1, spa: 1, spd: 1, spe: 1 } } },
    },
    'assets-1.js': {
      i: [
        { key: 'oran-berry', rarity: 0, name: 'Baya Aranja', desc: '+15', mods: [{ stat: 'maxHp', add: 15 }], max: 5 },
        { key: 'thick-club', rarity: 3, desc: 'x', mods: [] },
        { key: 'odd-charm', rarity: 2, desc: 'x', mods: [{ stat: 'typeBoost', type: 'fire', add: 0.1 }], max: 1 },
      ],
      r: [
        { key: 'ancient-amber', rarity: 2, name: 'Ámbar', mods: [{ stat: 'armor', add: 2 }], passiveName: 'Caparazón', passiveDesc: 'Bloquea', params: { chance: 0.1, label: 'x' } },
        { key: 'coin', rarity: 1, name: 'Moneda', mods: [], passive: { name: 'Suerte', desc: 'Oro', params: { gold: 2 } } },
      ],
      u: fh(5, 'u', 7),
    },
    'buildplan-1.js': {
      p: new Map<string, unknown>([
        ['photosynthesis', { name: 'Fotosíntesis', desc: 'Regenera', mods: [{ stat: 'regen', add: 0.3 }] }],
        ['torrent-shell', { name: 'Caparazón', desc: 'Pulso', mods: [], tick: fh(6, 'tick', 1) }],
        ['overgrow', { name: 'Espesura', desc: 'Daño' }],
      ]),
    },
    'moves-1.js': {
      m: new Map([
        ['razor-leaf', { key: 'razor-leaf', name: 'Hoja Afilada', type: 'grass', cls: 'physical', arch: 'strike', dmg: 12, cd: 1.2, count: 1, area: 1, speed: 10, dur: 0, pierce: 0, status: null, statusChance: 0, drain: 0, critBonus: 0.1, flinch: 0, power: 1 }],
        ['solar-beam', { key: 'solar-beam', type: 'grass', type2: 'fire', category: 'special', arch: 'wave', dmg: 30, cd: 4, status: 'burn' }],
      ]),
      c: Object.fromEntries((['normal', 'fire', 'water', 'grass', 'electric', 'ice', 'fighting', 'poison', 'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy'] as const).map(t => [t, t === 'fire' ? { grass: 2 } : {}])),
    },
    'it-1.js': { default: Object.fromEntries([['Fotosíntesis', 'Fotosintesi'], ['__proto__', 'proto'], ['constructor', 'costruttore'], ...Array.from({ length: 23 }, (_, i) => [`Texto ${i}`, `Testo ${i}`])]) },
    'other-1.js': {
      notDict: Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`Nope ${i}`, `x`])),
      sameMove: { key: 'razor-leaf', name: 'Hoja Afilada', type: 'grass', cls: 'physical', arch: 'strike', dmg: 12, cd: 1.2, count: 1, area: 1, speed: 10, dur: 0, pierce: 0, status: null, statusChance: 0, drain: 0, critBonus: 0.1, flinch: 0, power: 1 },
      otherBeam: { key: 'solar-beam', type: 'grass', category: 'special', arch: 'wave', dmg: 99, cd: 4 },
      nearMiss: [
        { key: 'broken-item', rarity: 1, desc: 'x', mods: [{ stat: 'maxHp' }] },
        { key: 'rare-mon', rarity: 2, types: ['fire'], base: { hp: 1, atk: 1, def: 1, spa: 1, spd: 1, spe: 1 } },
        { key: 'odd-move', arch: 'laser', type: 'fire', cd: 1, dmg: 1 },
        { key: 'enemy', kind: 'boss' },
      ],
    },
  }
}

describe('extractGameData', () => {
  const ex = extractGameData(fakeModules(), { version: 'v-test', extractedAt: '2026-11-28T00:00:00.000Z' })
  const d = ex.data

  test('il risultato rispetta lo schema', () => expect(gameDataSchema.safeParse(d).success).toBe(true))
  test('normalizza i Pokémon (forme diverse, primo vince sui duplicati)', () => {
    expect(d.mons.map(m => m.key)).toEqual(['bulbasaur', 'squirtle'])
    expect(d.mons[0]).toEqual({ key: 'bulbasaur', name: 'Bulbasaur', types: ['grass', 'poison'], base: { hp: 45, atk: 49, def: 49, spa: 65, spd: 65, spe: 45 }, passive: 'photosynthesis', learnable: ['razor-leaf', 'solar-beam'] })
    expect(d.mons[1]).toEqual({ key: 'squirtle', name: 'squirtle', types: ['water'], base: { hp: 44, atk: 48, def: 65, spa: 50, spd: 64, spe: 43 }, learnable: ['water-gun'] })
    expect(ex.raw.mons.get('bulbasaur')).toMatchObject({ passive: 'photosynthesis' })
    // il duplicato con contenuto diverso viene segnalato, con i file di entrambi
    expect(ex.warnings.find(w => w.includes('"bulbasaur"'))).toMatch(/duplicat.*registry-1\.js.*registry-1\.js/)
  })
  test('duplicati: avviso tra file diversi solo se il contenuto cambia', () => {
    expect(ex.warnings.find(w => w.includes('"solar-beam"'))).toMatch(/moves-1\.js.*other-1\.js/)
    expect(ex.warnings.some(w => w.includes('"razor-leaf"'))).toBe(false)
    expect(d.moves.find(m => m.key === 'solar-beam')!.dmg).toBe(30) // vince il primo
  })
  test('oggetti quasi riconosciuti ma scartati vengono segnalati con qualche chiave', () => {
    const w = ex.warnings.find(x => /non riconosciut/.test(x))!
    expect(w).toMatch(/^4 oggetti/)
    for (const k of ['broken-item', 'rare-mon', 'odd-move', 'enemy']) expect(w).toContain(k)
    expect(w).toContain('other-1.js')
  })
  test('normalizza le mosse con valori predefiniti e avvisi', () => {
    expect(d.moves.find(m => m.key === 'razor-leaf')).toMatchObject({ name: 'Hoja Afilada', cls: 'physical', arch: 'strike', critBonus: 0.1 })
    const sb = d.moves.find(m => m.key === 'solar-beam')!
    expect(sb).toMatchObject({ name: 'solar-beam', type2: 'fire', cls: 'special', count: 1, power: 1, area: 0, status: 'burn' })
    expect(ex.warnings.some(w => /mosse.*count/.test(w))).toBe(true)
  })
  test('normalizza fusioni (pair piatto → array)', () => {
    expect(d.fusions.map(f => f.key)).toEqual(['fu-1', 're-steam', 're-x', 'glitch'])
    expect(d.fusions[0]).toMatchObject({ name: 'Rayo Floral', desc: '', moves: ['razor-leaf', 'solar-beam'] })
    expect(d.fusions[2]).toMatchObject({ pair: [['water'], ['fire']], member: 1 })
  })
  test('normalizza strumenti, scarta i mod sconosciuti con avviso', () => {
    expect(d.items.map(i => i.key)).toEqual(['oran-berry', 'thick-club', 'odd-charm'])
    expect(d.items[1]).toMatchObject({ name: 'thick-club', mods: [], max: 1 })
    expect(d.items[2]!.mods).toEqual([])
    expect(ex.warnings.some(w => w.includes('typeBoost'))).toBe(true)
    expect(ex.warnings.some(w => /strumenti.*max/.test(w))).toBe(true)
  })
  test('normalizza reliquie piatte e annidate, tiene solo params numerici', () => {
    expect(d.relics).toEqual([
      { key: 'ancient-amber', name: 'Ámbar', rarity: 2, mods: [{ stat: 'armor', add: 2 }], passiveName: 'Caparazón', passiveDesc: 'Bloquea', params: { chance: 0.1 } },
      { key: 'coin', name: 'Moneda', rarity: 1, mods: [], passiveName: 'Suerte', passiveDesc: 'Oro', params: { gold: 2 } },
    ])
  })
  test('passive dalla Map, con hasTick', () => {
    expect(d.passives).toEqual([
      { key: 'photosynthesis', name: 'Fotosíntesis', desc: 'Regenera', mods: [{ stat: 'regen', add: 0.3 }], hasTick: false },
      { key: 'torrent-shell', name: 'Caparazón', desc: 'Pulso', mods: [], hasTick: true },
      { key: 'overgrow', name: 'Espesura', desc: 'Daño', mods: [], hasTick: false },
    ])
  })
  test('tabella dei tipi e dizionario solo dal bundle it-*', () => {
    expect(d.typeChart.fire).toEqual({ grass: 2 })
    expect(d.dict?.['Fotosíntesis']).toBe('Fotosintesi')
    expect(Object.keys(d.dict!)).toHaveLength(26)
  })
  test('il dizionario tiene __proto__ e constructor come voci normali, anche dopo lo schema e il JSON', () => {
    expect(Object.hasOwn(d.dict!, '__proto__')).toBe(true)
    expect(d.dict!['constructor']).toBe('costruttore')
    // main() valida con lo schema ma scrive l'oggetto originale: l'output di zod scarta la chiave "__proto__"
    expect(gameDataSchema.safeParse(d).success).toBe(true)
    const back = JSON.parse(JSON.stringify(d)) as GameData
    expect(Object.hasOwn(back.dict!, '__proto__')).toBe(true)
    expect(back.dict!['constructor']).toBe('costruttore')
  })
  test('raccoglie le funzioni con file e percorso', () => {
    expect(ex.functions.map(f => `${f.file}:${f.path}`)).toEqual(expect.arrayContaining(['stats-1.js:a', 'stats-1.js:i', 'assets-1.js:u']))
  })
  test('versione e data', () => { expect(d.version).toBe('v-test'); expect(d.extractedAt).toBe('2026-11-28T00:00:00.000Z') })
})

describe('checkThresholds', () => {
  test('le soglie del brief', () => expect(THRESHOLDS).toEqual({ mons: 151, moves: 100, fusions: 100, items: 40, relics: 30, passives: 10 }))
  const big = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `k${i}` }))
  const full = { ...fixtureData, mons: big(151), moves: big(100), fusions: big(100), items: big(40), relics: big(30), passives: big(10) } as unknown as GameData
  test('passa quando tutto è sopra soglia', () => expect(() => checkThresholds(full)).not.toThrow())
  test('fallisce dicendo cosa manca', () => {
    let msg = ''
    try { checkThresholds({ ...full, mons: big(12) as unknown as GameData['mons'], relics: big(29) as unknown as GameData['relics'] }) } catch (e) { msg = (e as Error).message }
    expect(msg).toMatch(/mons: 12 < 151/); expect(msg).toMatch(/relics: 29 < 30/)
    expect(msg).not.toMatch(/moves/)
  })
  test('fallisce se la tabella dei tipi è incompleta', () => {
    const { fire: _f, ...rest } = fixtureData.typeChart
    expect(() => checkThresholds({ ...full, typeChart: rest as GameData['typeChart'] })).toThrow(/typeChart: 17 < 18/)
  })
})

describe('findArmorSnippets', () => {
  test('trova la funzione di riduzione danni dell\'armatura', () => {
    const code = 'const a=1;function q(e){return e.armor}function dr(e,t){const n=Math.max(0,t.armor||0);return e*(100/(100+n*4))}let z=2;'
    const s = findArmorSnippets(code)
    expect(s[0]).toContain('100/(100+n*4)')
  })
  test('nessun risultato se non c\'è armor', () => expect(findArmorSnippets('function f(){return 1}')).toEqual([]))
})
