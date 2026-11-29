import { describe, test, expect } from 'vitest'
import { walk, extractGameData, checkThresholds, checkRoster, rosterIssue, THRESHOLDS, findArmorSnippets, findArmorFormula, describeArmor, planArmorOutput } from '../../scripts/extract/extract'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
        { key: 'fu-1', kind: 'signature', moves: ['razor-leaf', 'solar-beam'], type: 'grass', cls: 'special', cd: 3.4, power: 1, hits: 4.6, range: 8, status: null, name: 'Rayo Floral', repeats: true },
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
      // tabella degli archetipi (forma del gioco, numeri inventati): danno, ricarica e lista dei miglioramenti
      t: Object.fromEntries((['strike', 'lob', 'wave', 'nova', 'beam', 'orbit', 'cone', 'dash', 'bolt', 'weather'] as const)
        .map(k => [k, { dmg: 10, cd: 1, stats: k === 'weather' ? ['cd', 'dur'] : ['dmg', 'cd', 'area'] }])),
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
    // copie delle fusioni che si ripetono: solo il flag, solo se vero
    expect(d.fusions[0].repeats).toBe(true)
    expect('repeats' in d.fusions[1]).toBe(false)
  })
  test('archetipi: liste dei miglioramenti dei livelli', () => {
    expect(Object.keys(d.archetypes ?? {}).length).toBe(10)
    expect(d.archetypes!.strike).toEqual({ stats: ['dmg', 'cd', 'area'] })
    expect(d.archetypes!.weather).toEqual({ stats: ['cd', 'dur'] })
  })
  test('normalizza strumenti, scarta i mod sconosciuti con avviso', () => {
    expect(d.items.map(i => i.key)).toEqual(['oran-berry', 'thick-club', 'odd-charm'])
    // senza max vale il predefinito del gioco (max ?? 10), senza avviso
    expect(d.items[1]).toMatchObject({ name: 'thick-club', mods: [], max: 10 })
    expect(d.items[2]!.mods).toEqual([])
    expect(ex.warnings.some(w => w.includes('typeBoost'))).toBe(true)
    expect(ex.warnings.some(w => /strumenti.*max/.test(w))).toBe(false)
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

describe('extractGameData sulle forme reali di reliquie e passive', () => {
  const ex = extractGameData({
    'assets-1.js': {
      relics: [
        { key: 'r-a', rarity: 0, name: 'Reliquia A', mods: [{ stat: 'damage', mul: 1.05 }], passive: 'Cacciatore', desc: 'Più danno', v: { elite: 0.12 } },
        { key: 'r-b', rarity: 1, name: 'Reliquia B', mods: [], passive: 'Marea', desc: 'Cura', v: {} },
      ],
      relicMap: new Map([['r-a', { key: 'r-a', rarity: 0, name: 'Reliquia A', mods: [{ stat: 'damage', mul: 1.05 }], passive: 'Cacciatore', desc: 'Più danno', v: { elite: 0.12 } }]]),
      items: [{ key: 'it-a', rarity: 0, desc: 'x', mods: [], tags: ['type:fire'] }],
    },
    'buildplan-1.js': {
      passives: { p1: { name: 'Uno', desc: 'a', mods: [] }, p2: { name: 'Due', desc: 'b' }, p3: { desc: 'c', mods: [] } },
    },
  }, { version: 'v-test', extractedAt: '2026-11-28T00:00:00.000Z' })
  const d = ex.data
  test('reliquie: passive → passiveName, desc → passiveDesc, v → params; niente doppioni tra array e Map', () => {
    expect(d.relics).toEqual([
      { key: 'r-a', name: 'Reliquia A', rarity: 0, mods: [{ stat: 'damage', mul: 1.05 }], passiveName: 'Cacciatore', passiveDesc: 'Più danno', params: { elite: 0.12 } },
      { key: 'r-b', name: 'Reliquia B', rarity: 1, mods: [], passiveName: 'Marea', passiveDesc: 'Cura', params: {} },
    ])
    expect(ex.warnings.some(w => w.includes('duplicat'))).toBe(false)
  })
  test('le reliquie non finiscono tra gli strumenti', () => expect(d.items.map(i => i.key)).toEqual(['it-a']))
  test('passive senza nome: si tengono, con la chiave come nome e un avviso', () => {
    expect(d.passives.map(p => [p.key, p.name])).toEqual([['p1', 'Uno'], ['p2', 'Due'], ['p3', 'p3']])
    expect(ex.warnings.some(w => /passive.*nome mancante/.test(w))).toBe(true)
  })
})

describe('extractGameData con i file di /data/ (forme sintetiche)', () => {
  const base = (n: number) => ({ hp: n, atk: n, def: n, spa: n, spd: n, spe: n })
  // 20 specie: 1 → 2 (evoluzione), 3 fuori dal limite della stagione e altre di riempimento
  const species = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, key: `sp-${i + 1}`, name: `Esp ${i + 1}`, types: ['grass'], stats: base(40 + i), evoFrom: null as number | null, abilities: [i + 1] }))
  species[1]!.evoFrom = 1
  const ids = <T>(f: (i: number) => T) => Object.fromEntries(Array.from({ length: 20 }, (_, i) => [String(i + 1), f(i)]))
  const gameMove = (key: string) => ({ key, name: key, type: 'grass', cls: 'special', arch: 'strike', dmg: 10, cd: 1 })
  const files = {
    'pokemon.json': species,
    'learnsets.json': ids(i => (i === 0 ? [[101, 1], [999, 5]] : i === 1 ? [[102, 20]] : [])),
    'abilities.json': ids(i => ({ key: `ab-${i + 1}`, name: `Abilidad ${i + 1}`, desc: `Desc ${i + 1}` })),
    'moves.json': Array.from({ length: 20 }, (_, i) => ({ id: 101 + i, key: `m${101 + i}`, name: `Mov ${101 + i}`, type: 'grass', cls: 'special' })),
    'types.json': { types: ['normal', 'fire', 'water', 'grass', 'electric', 'ice', 'fighting', 'poison', 'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy'], chart: Array.from({ length: 18 }, (_, i) => Array.from({ length: 18 }, (_, j) => (i === 1 && j === 3 ? 2 : 1))), names: { fire: 'Fuego', grass: 'Planta' } },
    'items.json': Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i === 0 ? 'it-a' : `x-${i}`, { id: i, name: i === 0 ? 'Objeto A' : `X ${i}`, desc: 'd' }])),
    'i18n/it.json': { pokemon: ids(i => (i === 0 ? 'Specie 1' : `Esp ${i + 1}`)), abilities: ids(i => ({ name: `Abilità ${i + 1}`, desc: `Descr ${i + 1}` })), types: { fire: 'Fuoco', grass: 'Erba' }, moves: { 101: 'Mossa 101' }, items: { 'it-a': { name: 'Strumento A' } } },
    'strano.json': { nulla: 1 },
  }
  const modules = {
    'assets-1.js': {
      season: { season: 4, maxDex: 19 },
      roster: [{ id: 1, passive: 'p-roster', kit: ['m103', 'non-del-gioco'] }],
      items: [{ key: 'it-a', rarity: 0, desc: 'x', mods: [] }],
    },
    'buildplan-1.js': { passives: { 'ab-5': { desc: 'senza nome' }, p2: { name: 'Due', desc: 'b' }, p3: { name: 'Tre', desc: 'c' } } },
    'moves-1.js': { m: [gameMove('m101'), gameMove('m102'), gameMove('m103')] },
  }
  const ex = extractGameData(modules, { version: 'v-test', extractedAt: '2026-11-28T00:00:00.000Z' }, files)
  const d = ex.data
  const mon = (k: string) => d.mons.find(m => m.key === k)!
  test('Pokémon dalle specie, solo fino a maxDex', () => {
    expect(d.mons).toHaveLength(19)
    expect(mon('sp-20')).toBeUndefined()
    expect(ex.notes).toEqual({ speciesOutsideDex: 1, maxDex: 19, roster: { entries: 1, fallback: 17, mons: 19 } })
    expect(mon('sp-1')).toMatchObject({ name: 'Esp 1', types: ['grass'], base: base(40) })
  })
  test('passiva dal roster della linea evolutiva, altrimenti la prima abilità', () => {
    expect(mon('sp-1').passive).toBe('p-roster')
    expect(mon('sp-2').passive).toBe('p-roster')
    expect(mon('sp-3').passive).toBe('ab-3')
  })
  test('mosse apprendibili: kit + learnset della linea, solo mosse del gioco', () => {
    expect(mon('sp-1').learnable.sort()).toEqual(['m101', 'm103'])
    expect(mon('sp-2').learnable.sort()).toEqual(['m101', 'm102', 'm103'])
  })
  test('kit del roster in ordine e livelli d\'apprendimento del learnset (il più basso della linea)', () => {
    expect(mon('sp-1').kit).toEqual(['m103', 'non-del-gioco'])
    expect(mon('sp-1').learnLevels).toEqual({ m101: 1 })
    expect(mon('sp-2').kit).toEqual(['m103', 'non-del-gioco'])
    expect(mon('sp-2').learnLevels).toEqual({ m101: 1, m102: 20 })
    expect(mon('sp-3').kit).toBeUndefined()
    expect(mon('sp-3').learnLevels).toBeUndefined()
  })
  test('tabella dei tipi da types.json', () => {
    expect(Object.keys(d.typeChart)).toHaveLength(18)
    expect(d.typeChart.fire!.grass).toBe(2)
  })
  test('nomi mancanti presi da items.json e abilities.json', () => {
    expect(d.items.find(i => i.key === 'it-a')!.name).toBe('Objeto A')
    expect(d.passives.find(p => p.key === 'ab-5')!.name).toBe('Abilidad 5')
    expect(ex.warnings.some(w => /nome mancante/.test(w))).toBe(false)
  })
  test('dizionario ES→IT dai file di /data/ (solo voci che cambiano)', () => {
    expect(d.dict).toMatchObject({ 'Esp 1': 'Specie 1', 'Abilidad 3': 'Abilità 3', 'Desc 3': 'Descr 3', Fuego: 'Fuoco', Planta: 'Erba', 'Mov 101': 'Mossa 101', 'Objeto A': 'Strumento A' })
    expect(Object.hasOwn(d.dict!, 'Esp 2')).toBe(false)
  })
  test('un file di dati sconosciuto è segnalato', () => {
    expect(ex.warnings.some(w => w.includes('strano.json'))).toBe(true)
  })
  test('mosse del kit del roster assenti tra le mosse del gioco: avviso con conteggio ed esempi', () => {
    expect(ex.warnings.find(w => /kit del roster/.test(w))).toMatch(/^mons: 1 mosse del kit del roster non trovate tra le mosse del gioco \(scartate\): non-del-gioco \(roster 1\)$/)
  })
  test('Pokémon senza mosse apprendibili: un avviso con il conteggio e le chiavi', () => {
    const w = ex.warnings.find(x => /senza mosse del gioco apprendibili/.test(x))!
    expect(w).toMatch(/^mons: 17 senza mosse del gioco apprendibili: sp-3, sp-4/)
    expect(w).toMatch(/e altri 9$/)
  })
  test('roster non esportato (v0.10.45): letto dal testo dei bundle, completa quello esportato', () => {
    const { roster: _r, ...noRoster } = modules['assets-1.js']
    const mods = { ...modules, 'assets-1.js': noRoster }
    const meta = { version: 'v-test', extractedAt: '2026-11-28T00:00:00.000Z' }
    const lost = extractGameData(mods, meta, files)
    expect(lost.data.mons.find(m => m.key === 'sp-1')!.passive).toBe('ab-1')
    expect(lost.data.mons.find(m => m.key === 'sp-1')!.kit).toBeUndefined()
    expect(lost.warnings.some(x => x.startsWith('ATTENZIONE: roster giocabile non trovato'))).toBe(true)
    expect(() => checkRoster(lost)).toThrow(/Roster non riconosciuto/)
    const found = extractGameData(mods, meta, files, { roster: [{ id: 1, passive: 'p-testo', kit: ['m103'], evoLevels: [27] }, { id: 2, passive: 'p-due', kit: ['m101'] }] })
    expect(found.data.mons.find(m => m.key === 'sp-1')).toMatchObject({ passive: 'p-testo', kit: ['m103'] })
    // i livelli di evoluzione del roster letto dal testo valgono come quelli del roster esportato
    expect(found.data.mons.find(m => m.key === 'sp-2')!.evoLevels).toEqual([27])
    expect(found.notes!.roster).toEqual({ entries: 2, fallback: 17, mons: 19 })
    // quello esportato vince per id
    const both = extractGameData(modules, meta, files, { roster: [{ id: 1, passive: 'p-testo', kit: ['m101'] }] })
    expect(both.data.mons.find(m => m.key === 'sp-1')!.passive).toBe('p-roster')
  })
  test('roster rotto: avviso forte e stop se manca o se più della metà dei Pokémon resta senza', () => {
    expect(rosterIssue({ entries: 0, fallback: 251, mons: 251 })).toMatch(/non trovato/)
    expect(rosterIssue({ entries: 3, fallback: 200, mons: 251 })).toMatch(/^200 Pokémon su 251 senza voce del roster/)
    expect(rosterIssue({ entries: 138, fallback: 40, mons: 251 })).toBeNull()
    expect(rosterIssue({ entries: 0, fallback: 0, mons: 0 })).toBeNull()
    expect(() => checkRoster({ notes: { speciesOutsideDex: 0, maxDex: null, roster: { entries: 138, fallback: 40, mons: 251 } } })).not.toThrow()
  })
  test('Pokémon senza passiva: l\'avviso nomina la chiave', () => {
    const sp = species.map(x => (x.id === 4 ? { ...x, abilities: [] } : x))
    const ex2 = extractGameData(modules, { version: 'v-test', extractedAt: '2026-11-28T00:00:00.000Z' }, { ...files, 'pokemon.json': sp })
    expect(ex2.warnings).toContain('mons: 1 senza passiva (né dal roster né da abilities.json): sp-4')
  })
})

describe('formula dell\'armatura', () => {
  // INVENTATO: stessa forma cercata dal detector, costanti e nomi di fantasia (non è codice del gioco)
  const code = 'const CAP=.9;function armorPart(s){const n=x=>x/s.total*6;return{hp:1,armor:2*n(s.def)+1*n(s.spd)}}const reduce=x=>Math.min(CAP,x/(x+50));export{reduce}'
  test('trova costante, tetto e pesi di Def e Dif. Sp.', () => {
    expect(findArmorFormula(code)).toEqual({ k: 50, cap: 0.9, perDef: 2, perSpd: 1 })
    expect(findArmorFormula('const x=1')).toBeNull()
  })
  test('tetto scritto come numero', () => {
    expect(findArmorFormula('const f=v=>Math.min(.75,v/(v+20))')).toEqual({ k: 20, cap: 0.75, perDef: null, perSpd: null })
  })
  test('descrizione testuale, senza codice', () => {
    const txt = describeArmor(findArmorFormula(code)!, 'stats-1.js', 'v-test').join('\n')
    expect(txt).toContain('armatura / (armatura + 50)')
    expect(txt).toContain('al massimo 0,9')
    expect(txt).toContain('45 armatura → -47%')
    expect(txt).not.toContain('Math.min')
  })
  test('docs/reference/armor.txt riceve solo la descrizione; i frammenti di codice vanno nella cache', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bonk-armor-'))
    try {
      mkdirSync(join(dir, 'assets'))
      writeFileSync(join(dir, 'assets', 'main-1.js'), 'function dr(e,t){const n=Math.max(0,t.armor||0);return e*(100/(100+n*4))}')
      const onlySnippets = planArmorOutput(dir, 'v-test')
      expect(onlySnippets.doc).toBeNull()
      expect(onlySnippets.candidates).toContain('100/(100+n*4)')
      writeFileSync(join(dir, 'assets', 'stats-1.js'), code)
      const withFormula = planArmorOutput(dir, 'v-test')
      expect(withFormula.candidates).toBeNull()
      expect(withFormula.doc).toContain('armatura / (armatura + 50)')
      expect(withFormula.doc).not.toMatch(/Math\.|=>|function/)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('mosse costruite dal gioco', () => {
  const real = { key: 'm-a', name: 'Mov A', type: 'grass', cls: 'physical', arch: 'barrage', dmg: 4.6, cd: 1, count: 4, area: 0.35, speed: 30, dur: 0.6, pierce: 0, status: 'root', statusChance: 0.12, drain: 0, critBonus: 0.15, flinch: 0, power: 55, buff: null }
  const pseudo = { id: 50000, key: 'fu-1', name: 'Fusione', type: 'grass', cls: 'special', arch: 'fusion', dmg: 19, cd: 2.9, count: 0, area: 5, speed: 1, dur: 1, pierce: 99, power: 100 }
  const ex = extractGameData({ 'moves-1.js': { n: new Map([[50000, pseudo]]) }, 'moves-1.js#mosse-costruite': { moves: [real] } }, { version: 'v-test', extractedAt: '2026-11-28T00:00:00.000Z' })
  test('archetipi reali accettati, campi extra ignorati', () => {
    expect(ex.data.moves).toHaveLength(1)
    expect(ex.data.moves[0]).toMatchObject({ key: 'm-a', arch: 'barrage', count: 4, status: 'root' })
    expect(Object.hasOwn(ex.data.moves[0]!, 'buff')).toBe(false)
  })
  test('le fusioni registrate anche come mosse (arch fusion) non diventano MoveDef', () => {
    expect(ex.data.moves.some(m => m.key === 'fu-1')).toBe(false)
  })
  test('una mossa arch fusion senza FusionDef con la stessa chiave viene segnalata', () => {
    expect(ex.warnings).toContain('mosse: 1 mosse con arch "fusion" senza una fusione con la stessa chiave (scartate): fu-1')
    const fusion = { key: 'fu-1', kind: 'signature', moves: ['m-a', 'm-b'], type: 'grass', cls: 'special', cd: 3, power: 1, hits: 2 }
    const ok = extractGameData({ 'registry-1.js': { f: [fusion] }, 'moves-1.js': { n: new Map([[50000, pseudo]]) } }, { version: 'v-test', extractedAt: 'x' })
    expect(ok.warnings.some(w => w.includes('arch "fusion"'))).toBe(false)
  })
})

describe('extractGameData: mappe, Laboratorio e stadio evolutivo', () => {
  const base = (n: number) => ({ hp: n, atk: n, def: n, spa: n, spd: n, spe: n })
  const species = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, key: `sp-${i + 1}`, name: `Esp ${i + 1}`, types: ['grass'], stats: base(40 + i), evoFrom: null as number | null, evoStage: i % 3, abilities: [] }))
  const map = (id: string, extra: Record<string, unknown> = {}) => ({
    id, name: `Mapa ${id}`, desc: 'd', size: 360, types: ['grass', 'bug'], late: ['fairy'], residents: [1, 2, 3], specials: [4],
    weather: ['clear', 'rain'], bosses: [5], legendaries: [6], guardians: [[5, 1, 7]], totems: [[8, 9]], summoners: [[10]], sky: [1, 2], ...extra,
  })
  const lab = [
    { id: 'slot-move', name: 'Cuarto', desc: 'x', icon: 'tm-case', max: 1 },
    { id: 'slot-vit', name: 'Vit', desc: 'x', icon: 'protein', max: 2 },
    { id: 'reroll', name: 'R', desc: 'x', icon: 'rope', max: 6 },
    { id: 'skip', name: 'S', desc: 'x', icon: 'x', max: 6 },
    { id: 'dmg', name: 'Entrenamiento', desc: '+4%', icon: 'protein', max: 8, stat: 'damage', per: 0.04 },
    { id: 'hp', name: 'Resistencia', desc: '+8', icon: 'hp-up', max: 8, stat: 'maxHp', per: 8 },
    { id: 'atkspd', name: 'Ritmo', desc: '+2%', icon: 'x', max: 5, stat: 'attackSpeed', per: 0.02 },
    { id: 'weird', name: 'Raro', desc: 'x', icon: 'x', max: 3, stat: 'nonEsiste', per: 1 },
  ]
  const modules = {
    'assets-1.js': {
      season: { season: 4, maxDex: 19 }, lab,
      maps: [map('forest'), map('desert', { residents: [1, 20] }), map('coast', { sanctuary: { name: 'S', arena: 'coast', legendaries: [6] } }), map('cave'), { id: 'vuota', name: 'V', desc: '', types: ['ghost'], weather: [] }],
    },
  }
  const files = { 'pokemon.json': species }
  const ex = extractGameData(modules, { version: 'v-test', extractedAt: '2026-11-28T00:00:00.000Z' }, files)
  const d = ex.data

  test('mappe: specie risolte in chiavi, pesi per ruolo (il ruolo più frequente vince)', () => {
    expect(d.maps).toHaveLength(4)
    const f = d.maps!.find(m => m.key === 'forest')!
    expect(f).toMatchObject({ name: 'Mapa forest', types: ['grass', 'bug'], late: ['fairy'], bosses: ['sp-5'], legendaries: ['sp-6'], weather: ['clear', 'rain'] })
    const w = Object.fromEntries(f.enemies.map(e => [e.mon, e.w]))
    expect(w).toEqual({ 'sp-1': 1, 'sp-2': 1, 'sp-3': 1, 'sp-4': 0.25, 'sp-5': 0.5, 'sp-7': 0.5, 'sp-8': 0.5, 'sp-9': 0.5, 'sp-10': 0.5 })
  })
  test('mappe: guardiani candidati per zona e leggendari del santuario', () => {
    const f = d.maps!.find(m => m.key === 'forest')!
    expect(f.guardians).toEqual([['sp-5', 'sp-1', 'sp-7']])
    expect(f.sanctuary).toBeUndefined()
    expect(d.maps!.find(m => m.key === 'coast')!.sanctuary).toEqual({ legendaries: ['sp-6'] })
  })
  test('mappe: specie oltre maxDex scartate con un avviso', () => {
    const desert = d.maps!.find(m => m.key === 'desert')!
    expect(desert.enemies.map(e => e.mon)).not.toContain('sp-20')
    expect(ex.warnings).toContain('mappe: 1 specie nemiche non presenti tra i Pokémon estratti (scartate): 20')
  })
  test('mappe senza nemici noti: scartate con un avviso', () => {
    expect(d.maps!.map(m => m.key)).not.toContain('vuota')
    expect(ex.warnings).toContain('mappe senza nemici tra i Pokémon estratti (scartate): vuota')
  })
  test('Laboratorio: chiave da id, statistica solo se nota', () => {
    expect(d.lab).toHaveLength(8)
    expect(d.lab!.find(u => u.key === 'dmg')).toEqual({ key: 'dmg', name: 'Entrenamiento', desc: '+4%', max: 8, stat: 'damage', per: 0.04 })
    expect(d.lab!.find(u => u.key === 'slot-vit')).toEqual({ key: 'slot-vit', name: 'Vit', desc: 'x', max: 2 })
    expect(d.lab!.find(u => u.key === 'weird')!.stat).toBeUndefined()
    expect(ex.warnings).toContain('laboratorio/weird: statistica sconosciuta "nonEsiste" scartata')
  })
  test('stadio evolutivo dalle specie', () => {
    expect(d.mons.find(m => m.key === 'sp-1')!.evoStage).toBe(0)
    expect(d.mons.find(m => m.key === 'sp-3')!.evoStage).toBe(2)
  })
  test('mappe, Laboratorio e Pokémon rispettano lo schema', () => {
    expect(() => gameDataSchema.shape.maps.parse(d.maps)).not.toThrow()
    expect(() => gameDataSchema.shape.lab.parse(d.lab)).not.toThrow()
    expect(() => gameDataSchema.shape.mons.parse(d.mons)).not.toThrow()
  })
  test('senza mappe né Laboratorio: un avviso per ciascuno e nessun campo', () => {
    const ex2 = extractGameData({ 'a.js': { season: { season: 4, maxDex: 19 } } }, { version: 'v', extractedAt: 'x' }, files)
    expect(ex2.data.maps).toBeUndefined()
    expect(ex2.data.lab).toBeUndefined()
    expect(ex2.warnings).toContain('mappe non trovate nei bundle: niente scelta della mappa')
    expect(ex2.warnings).toContain('Laboratorio non trovato nei bundle: niente opzione "Laboratorio al massimo"')
  })
})

describe('extractGameData: vitamine, statistiche della linea, mod per specie, passive e impulsi', () => {
  const st = (n: number) => ({ hp: n, atk: n, def: n, spa: n, spd: n, spe: n })
  // 1 → 2 (lineare); 3 → 4 e 3 → 5 (ramificata); 6 forma di Johto di 3 (non è un'evoluzione)
  const species = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, key: `sp-${i + 1}`, name: `Esp ${i + 1}`, types: ['grass'], stats: st(40 + i), evoFrom: null as number | null, abilities: [] }))
  species[1]!.evoFrom = 1
  species[3]!.evoFrom = 3
  species[4]!.evoFrom = 3
  species[5]!.evoFrom = 3
  const gameMove = (key: string, extra: object = {}) => ({ key, name: key, type: 'grass', cls: 'special', arch: 'nova', dmg: 10, cd: 1, ...extra })
  const modules = {
    'assets-1.js': {
      season: { season: 4, maxDex: 20 },
      vit: [
        { key: 'protein', name: 'Proteína', icon: 'p', stat: 'physical', per: 0.1, kind: 'mul', desc: 'Daño físico' },
        { key: 'lure', name: 'Cebo', icon: 'l', stat: 'eliteSpawn', per: 0.18, kind: 'mul', desc: 'x', extra: [{ stat: 'eliteDamage', mul: 0.05 }] },
        { key: 'dice', name: 'Dado', icon: 'd', stat: 'luck', per: 0, kind: 'add', desc: 'x', dice: true },
        { key: 'weird', name: 'Raro', icon: 'w', stat: 'nonexistent', per: 1, kind: 'add', desc: 'x' },
      ],
      forms: [{ form: 6, member: 1, from: 3, at: 'evo' }, { form: 19, member: 1, from: 18, at: 'grow' }, { form: 20, member: 1, from: 18, at: 'grow' }],
      extras: { 2: { desc: 'x', mods: [{ stat: 'special', mul: 1.2 }] }, 4: { desc: 'y', mods: [], rain: [{ stat: 'damage', mul: 1.3 }] }, 99: { desc: 'z', mods: [{ stat: 'armor', add: 1 }] } },
    },
    'buildplan-1.js': {
      passives: {
        plain: { name: 'Uno', desc: 'a', mods: [{ stat: 'armor', add: 1 }] },
        boost: { name: 'Due', desc: 'b', mods: [], typeBoost: { fire: 0.2, cosmic: 1 }, dmgTaken: 0.8 },
        hook: { name: 'Tre', desc: 'c', mods: [], lowHp: 0.4 },
      },
    },
    'moves-1.js': {
      m: [gameMove('m-a', { pulses: 3 }), gameMove('m-b', { pulses: 1 }), gameMove('m-c')],
      c: Object.fromEntries((['normal', 'fire', 'water', 'grass', 'electric', 'ice', 'fighting', 'poison', 'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy'] as const).map(t => [t, {}])),
    },
  }
  const files = { 'pokemon.json': species }
  const rules = [{ passive: 'plain', species: [1], mods: [{ stat: 'regen', add: 0.5 }] }]
  const ex = extractGameData(modules, { version: 'v-test', extractedAt: '2026-11-28T00:00:00.000Z' }, files, { passiveSpeciesRules: rules })
  const d = ex.data
  const mon = (k: string) => d.mons.find(m => m.key === k)!
  test('il risultato rispetta lo schema', () => expect(gameDataSchema.safeParse(d).error?.issues).toBeUndefined())
  test('vitamine: tabella del gioco, con extra e dado; statistica sconosciuta scartata con avviso', () => {
    expect(d.vitamins).toEqual([
      { key: 'protein', name: 'Proteína', desc: 'Daño físico', stat: 'physical', per: 0.1, kind: 'mul' },
      { key: 'lure', name: 'Cebo', desc: 'x', stat: 'eliteSpawn', per: 0.18, kind: 'mul', extra: [{ stat: 'eliteDamage', mul: 0.05 }] },
      { key: 'dice', name: 'Dado', desc: 'x', stat: 'luck', per: 0, kind: 'add', dice: true },
    ])
    expect(ex.warnings.some(w => /vitamine\/weird/.test(w))).toBe(true)
  })
  test('statistiche della linea: forma finale, media se ramificata, forme di Johto escluse', () => {
    expect(mon('sp-1').lineBase).toEqual(st(41))
    expect(mon('sp-2').lineBase).toEqual(st(41))
    expect(mon('sp-3').lineBase).toEqual(st((43 + 44) / 2))
    expect(mon('sp-6').lineBase).toEqual(st(45))
    expect(mon('sp-7').lineBase).toEqual(st(46))
  })
  test('mod per specie: tabella per id (con pioggia) e regole passiva + specie; id sconosciuti ignorati', () => {
    expect(d.speciesExtras).toEqual([
      { mon: 'sp-2', mods: [{ stat: 'special', mul: 1.2 }] },
      { mon: 'sp-4', mods: [], rain: [{ stat: 'damage', mul: 1.3 }] },
      { mon: 'sp-1', passive: 'plain', mods: [{ stat: 'regen', add: 0.5 }] },
    ])
  })
  test('passive: bonus di tipo e danno subito; campi in più → condizionale', () => {
    const p = (k: string) => d.passives.find(x => x.key === k)!
    expect(p('plain').conditional).toBeUndefined()
    expect(p('boost')).toMatchObject({ typeBoost: { fire: 0.2 }, dmgTaken: 0.8 })
    expect(p('boost').conditional).toBeUndefined()
    expect(p('hook').conditional).toBe(true)
  })
  test('impulsi delle mosse solo se > 1', () => {
    expect(d.moves.find(m => m.key === 'm-a')!.pulses).toBe(3)
    expect(d.moves.find(m => m.key === 'm-b')!.pulses).toBeUndefined()
    expect(d.moves.find(m => m.key === 'm-c')!.pulses).toBeUndefined()
  })
  test('senza tabelle: avvisi, nessun campo', () => {
    const ex2 = extractGameData({ 'moves-1.js': { m: modules['moves-1.js'].m } }, { version: 'v', extractedAt: 'x' }, {})
    expect(ex2.data.vitamins).toBeUndefined()
    expect(ex2.data.speciesExtras).toBeUndefined()
    expect(ex2.warnings).toContain('vitamine non trovate nei bundle: niente vitamine nelle build')
  })
})
