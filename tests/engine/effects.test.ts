import { describe, test, expect } from 'vitest'
import { applyModGroups, applyMods, applyTypeBoost, baseStatsFor, collectEffects, finalizeStats, groupFactor, labMaxStats, vitaminModsOf } from '../../src/engine/effects'
import { classBias, computeBaseStats, growthStage, lineStatsMon } from '../../src/engine/stats'
import type { Build, GameData, Mon } from '../../src/engine/types'
import { fixtureData as data } from '../fixtures/game-data.fixture'

const flat: Mon = { key: 't', name: 'T', types: ['normal'], base: { hp: 50, atk: 50, def: 50, spa: 50, spd: 50, spe: 50 }, learnable: [] }
const base = computeBaseStats(flat, 0)
const buildWith = (p: Partial<Build> = {}): Build => ({
  monKey: 'eevee', level: 0, moves: [], unions: [], items: {}, relics: [], vitamins: {}, ...p,
})
const sources = (r: ReturnType<typeof collectEffects>) => r.unmodeled.map(u => u.source)

describe('applyMods', () => {
  test('mul ≥ 1 dello stesso gruppo si sommano (gioco): ×1,25 e ×1,2 → ×1,45', () => {
    expect(applyMods(base, [{ stat: 'damage', mul: 1.25 }, { stat: 'damage', mul: 1.2 }]).damage).toBeCloseTo(base.damage * 1.45)
  })
  test('mul < 1 moltiplicano uno per uno; gruppi diversi si moltiplicano tra loro', () => {
    expect(applyMods(base, [{ stat: 'damage', mul: 0.9 }, { stat: 'damage', mul: 0.9 }, { stat: 'damage', mul: 1.3 }]).damage).toBeCloseTo(base.damage * 0.81 * 1.3)
    expect(applyModGroups(base, [[{ stat: 'damage', mul: 1.25 }], [{ stat: 'damage', mul: 1.2 }]]).damage).toBeCloseTo(base.damage * 1.5)
    expect(groupFactor([[{ stat: 'damage', mul: 1.25 }, { stat: 'damage', mul: 1.2 }], [{ stat: 'damage', mul: 0.5 }]], 'damage')).toBeCloseTo(1.45 * 0.5)
  })
  test('gli add di tutti i gruppi vengono prima dei mul', () => {
    const b0 = { ...base, armor: 0 }
    expect(applyModGroups(b0, [[{ stat: 'armor', mul: 2 }], [{ stat: 'armor', add: 5 }]]).armor).toBeCloseTo(10)
  })
  test('limiti del gioco: elusione ≤ 0,6, critico ≤ 1 con l\'eccesso in megacritico, velocità d\'attacco ≥ 0,3', () => {
    const f = finalizeStats({ ...base, evasion: 0.9, critChance: 1.3, attackSpeed: 0.1 })
    expect(f.evasion).toBe(0.6)
    expect(f.critChance).toBe(1)
    expect(f.megaCrit).toBeCloseTo(0.3)
    expect(f.attackSpeed).toBe(0.3)
  })
  test('add prima di mul', () => {
    const b0 = { ...base, armor: 0 }
    expect(applyMods(b0, [{ stat: 'armor', mul: 2 }, { stat: 'armor', add: 5 }]).armor).toBeCloseTo(10)
  })
  test('non muta lo stato in ingresso', () => {
    const copy = JSON.stringify(base)
    const out = applyMods(base, [{ stat: 'armor', add: 5 }])
    expect(JSON.stringify(base)).toBe(copy)
    expect(out).not.toBe(base)
  })
})

describe('collectEffects', () => {
  test('copie di strumento moltiplicano i mods', () => {
    const r = collectEffects(buildWith({ items: { 'quick-powder': 2 } }), data)
    expect(r.unmodeled).toEqual([])
    const s = applyModGroups(base, r.groups)
    expect(s.moveSpeed).toBeCloseTo(base.moveSpeed * (1 + 2 * 0.07))
  })
  test('reliquie e passive plain contribuiscono', () => {
    const r = collectEffects(buildWith({ monKey: 'bulbasaur', relics: ['lucky-coin'] }), data)
    expect(r.mods).toContainEqual({ stat: 'regen', add: 0.3 })
    expect(r.mods).toContainEqual({ stat: 'gold', mul: 1.1 })
  })
  test('effetto senza mods e senza special-effect → unmodeled', () => {
    const d = { ...data, items: [...data.items, { key: 'mistero', name: 'x', desc: '', rarity: 1 as const, mods: [], max: 1 }] }
    const r = collectEffects(buildWith({ items: { mistero: 1 } }), d)
    expect(r.unmodeled).toContainEqual({ source: 'mistero', reason: expect.any(String) })
  })
  test('reliquia con params non modellata', () => {
    const r = collectEffects(buildWith({ relics: ['ancient-amber'] }), data)
    expect(r.unmodeled).toContainEqual({ source: 'ancient-amber', reason: expect.any(String) })
    expect(r.mods).toContainEqual({ stat: 'armor', add: 2 })
  })
  test('reliquia senza mods né params ma con mods vuoti → unmodeled', () => {
    expect(sources(collectEffects(buildWith({ relics: ['ember-core'] }), data))).toContain('ember-core')
  })
  test('passiva con tick senza special → unmodeled', () => {
    const d = { ...data, passives: data.passives.map(p => (p.key === 'torrent-shell' ? { ...p, key: 'torrent-x' } : p)), mons: data.mons.map(m => (m.key === 'squirtle' ? { ...m, passive: 'torrent-x' } : m)) }
    const r = collectEffects(buildWith({ monKey: 'squirtle' }), d)
    expect(sources(r)).toContain('torrent-x')
  })
  test('torrent-shell modellato: scudo 8% PS', () => {
    const b = buildWith({ monKey: 'squirtle', level: 5 })
    const r = collectEffects(b, data)
    expect(r.unmodeled).toEqual([])
    const mon = data.mons.find(m => m.key === 'squirtle')!
    const st = computeBaseStats(mon, growthStage(5, mon.evoStage))
    expect(applyModGroups(st, r.groups).shieldMax).toBeCloseTo(0.08 * st.maxHp)
  })
  // Armatura portata a un valore noto con uno strumento di prova (le vitamine non sono più statistiche di base).
  const withPlate = (armor: number, extra: Partial<Build> = {}, d0: GameData = data) => {
    const mon = d0.mons.find(m => m.key === 'squirtle')!
    const a0 = baseStatsFor(buildWith({ monKey: 'squirtle' }), d0, mon).armor
    const d = { ...d0, items: [...d0.items, { key: 'plate', name: 'x', desc: '', rarity: 1 as const, mods: [{ stat: 'armor' as const, add: armor - a0 }], max: 1 }] }
    const b = buildWith({ monKey: 'squirtle', ...extra, items: { plate: 1, ...extra.items } })
    const st = baseStatsFor(b, d, mon)
    const without = applyModGroups(st, collectEffects({ ...b, items: Object.fromEntries(Object.entries(b.items).filter(([k]) => k !== 'thick-club')) }, d).groups)
    return { d, b, st, without }
  }
  test('thick-club modellato (gioco): fisico × (1 + min(0,5, armatura / 200))', () => {
    const { d, b, st, without } = withPlate(40, { items: { 'thick-club': 1 } })
    expect(without.armor).toBeCloseTo(40)
    const r = collectEffects(b, d)
    expect(sources(r)).not.toContain('thick-club')
    expect(applyModGroups(st, r.groups).physical).toBeCloseTo(without.physical * 1.2)
  })
  test('thick-club tetto +0,5 per copia, copie che si SOMMANO (2 copie → ×2)', () => {
    const { d, b, st, without } = withPlate(500, { items: { 'thick-club': 2 } })
    expect(applyModGroups(st, collectEffects(b, d).groups).physical).toBeCloseTo(without.physical * 2)
    const one = withPlate(500, { items: { 'thick-club': 1 } })
    expect(applyModGroups(one.st, collectEffects(one.b, one.d).groups).physical).toBeCloseTo(one.without.physical * 1.5)
  })
  test('rage-candy-bar: nessun mod statico, stima a runtime in ogni modalità, ×1,1 danno subito', () => {
    const b = buildWith({ items: { 'rage-candy-bar': 1 } })
    for (const o of ['damage', 'survival', 'speed'] as const) {
      const r = collectEffects(b, data, o)
      expect(sources(r)).not.toContain('rage-candy-bar')
      expect(r.mods).toEqual(collectEffects(buildWith(), data, o).mods)
      expect(r.estimatedSources).toContain('rage-candy-bar')
      expect(r.dmgTaken).toBeCloseTo(1.1)
    }
    // un solo moltiplicatore: due copie non cambiano nulla di statico
    expect(collectEffects(buildWith({ items: { 'rage-candy-bar': 2 } }), data, 'damage').dmgTaken).toBeCloseTo(1.1)
  })
  test('chiavi sconosciute → unmodeled', () => {
    const r = collectEffects(buildWith({ items: { ghost: 1 }, relics: ['nope'] }), data)
    expect(sources(r)).toEqual(expect.arrayContaining(['ghost', 'nope']))
    const r2 = collectEffects(buildWith({ monKey: 'missing' }), data)
    expect(sources(r2)).toContain('missing')
  })
  test('delta speciale non riscalato da mul semplici (thick-club + mul physical)', () => {
    const d0 = { ...data, items: [...data.items, { key: 'phys-mul', name: 'x', desc: '', rarity: 1 as const, mods: [{ stat: 'physical' as const, mul: 1.2 }], max: 1 }] }
    const { d, b, st } = withPlate(40, { items: { 'thick-club': 1, 'phys-mul': 1 } }, d0)
    expect(applyModGroups(st, collectEffects(b, d).groups).physical).toBeCloseTo(st.physical * 1.2 * 1.2)
  })
  test('torrent-shell con mul su maxHp: scudo esatto 8% dei PS finali', () => {
    const d = { ...data, items: [...data.items, { key: 'hp-mul', name: 'x', desc: '', rarity: 1 as const, mods: [{ stat: 'maxHp' as const, mul: 1.5 }, { stat: 'shieldMax' as const, mul: 2 }], max: 1 }] }
    const mon = data.mons.find(m => m.key === 'squirtle')!
    const stats = computeBaseStats(mon, growthStage(3, mon.evoStage))
    const r = collectEffects(buildWith({ monKey: 'squirtle', level: 3, items: { 'hp-mul': 1 } }), d)
    const out = applyModGroups(stats, r.groups)
    expect(out.shieldMax).toBeCloseTo(0.08 * stats.maxHp * 1.5)
  })
  test('mul nullo sulla stat → unmodeled', () => {
    const d = { ...data, items: [...data.items, { key: 'zero', name: 'x', desc: '', rarity: 1 as const, mods: [{ stat: 'shieldMax' as const, mul: 0 }], max: 1 }] }
    const r = collectEffects(buildWith({ monKey: 'squirtle', items: { zero: 1 } }), d)
    expect(sources(r)).toContain('torrent-shell')
  })
  test('reliquia con passiva (nome/descrizione) senza params né special → non valutata, mods applicati', () => {
    for (const key of ['lucky-coin', 'moon-shard']) {
      const r = collectEffects(buildWith({ relics: [key] }), data)
      expect(r.unmodeled).toContainEqual({ source: key, reason: 'passiva della reliquia non modellata' })
    }
    const coin = collectEffects(buildWith({ relics: ['lucky-coin'] }), data)
    expect(coin.mods).toContainEqual({ stat: 'gold', mul: 1.1 })
  })
  test('reliquia senza passiva (nome e descrizione vuoti) e con mods → interamente modellata', () => {
    const d = { ...data, relics: [...data.relics, { key: 'plain-relic', name: 'x', rarity: 1, mods: [{ stat: 'armor' as const, add: 1 }], passiveName: '', passiveDesc: ' ', params: {} }] }
    const r = collectEffects(buildWith({ relics: ['plain-relic'] }), d)
    expect(r.unmodeled).toEqual([])
    expect(r.mods).toContainEqual({ stat: 'armor', add: 1 })
  })
  test('passiva senza mods e senza tick → non valutata (mai zero silenzioso)', () => {
    expect(data.passives.find(p => p.key === 'night-veil')).toMatchObject({ mods: [], hasTick: false })
    const d = { ...data, mons: data.mons.map(m => (m.key === 'eevee' ? { ...m, passive: 'night-veil' } : m)) }
    const r = collectEffects(buildWith(), d)
    expect(r.unmodeled).toContainEqual({ source: 'night-veil', reason: 'effetto condizionale non modellato' })
  })
  test('effetti speciali con costanti provvisorie: sorgente marcata come stima', () => {
    const b = buildWith({ items: { 'rage-candy-bar': 1, 'thick-club': 1 } })
    expect(collectEffects(b, data, 'damage').estimatedSources).toEqual(['rage-candy-bar'])
    // il bonus dipende dai PS simulati: stima anche fuori da KO
    expect(collectEffects(b, data, 'survival').estimatedSources).toEqual(['rage-candy-bar'])
    expect(collectEffects(buildWith({ items: { 'thick-club': 1 } }), data, 'damage').estimatedSources).toEqual([])
  })
  test('reliquia senza mods né params: motivo dedicato', () => {
    const r = collectEffects(buildWith({ relics: ['ember-core'] }), data)
    expect(r.unmodeled).toContainEqual({ source: 'ember-core', reason: 'Reliquia senza effetti noti: non valutata' })
  })
})

describe('strumenti di tipo (×1,4 per copia, additivi)', () => {
  test('sommano +0,4 per copia al moltiplicatore del loro tipo', async () => {
    const { TYPE_ITEMS, TYPE_ITEM_BOOST_PER_COPY } = await import('../../data/special-effects')
    expect(TYPE_ITEMS.charcoal).toBe('fire')
    expect(Object.keys(TYPE_ITEMS)).toHaveLength(18)
    expect(TYPE_ITEM_BOOST_PER_COPY).toBe(0.4)
    const d = structuredClone(data)
    d.items.push({ key: 'charcoal', name: 'Carbón', desc: '', rarity: 0, mods: [{ stat: 'damage', mul: 1.03 }], max: 10 })
    const r = collectEffects(buildWith({ items: { charcoal: 2 } }), d)
    expect(r.typeBoost).toEqual({ fire: expect.closeTo(0.8) })
    expect(r.unmodeled.map(u => u.source)).not.toContain('charcoal')
    const s = applyTypeBoost(applyMods(base, r.mods), r.typeBoost)
    expect(s.typeBoost.fire).toBeCloseTo(1.8)
    expect(s.damage).toBeCloseTo(base.damage * 1.03 ** 2)
  })
})

describe('crescita e Laboratorio', () => {
  test('crescita (gioco): max(stadio evolutivo, Madurez a 24 e 44); Madurez 0 con evoluzione in attesa', () => {
    expect(growthStage(10)).toBe(0)
    expect(growthStage(24)).toBe(1)
    expect(growthStage(44)).toBe(2)
    expect(growthStage(10, 2)).toBe(2)
    expect(growthStage(30, 1)).toBe(1) // non 2: il massimo, non la somma
    expect(growthStage(50, 1)).toBe(2)
    expect(growthStage(99, 2)).toBe(2)
    expect(growthStage(50, 0, true)).toBe(0)
    expect(growthStage(50, 1, true)).toBe(1)
  })
  test('statistiche della linea (lineStats del gioco): base e classe dalla forma finale', () => {
    const mon = data.mons.find(m => m.key === 'bulbasaur')!
    expect(lineStatsMon(mon).base).toEqual(mon.lineBase)
    const eevee = data.mons.find(m => m.key === 'eevee')!
    expect(lineStatsMon(eevee)).toBe(eevee)
    const s = baseStatsFor(buildWith({ monKey: 'bulbasaur', level: 50 }), data, mon)
    expect(s).toEqual(computeBaseStats({ ...mon, base: mon.lineBase! }, 2))
    expect(s).not.toEqual(computeBaseStats(mon, 2))
    // classe del kit dalla linea: qui Bulbasaur (speciale) e la sua linea coincidono, una linea fisica cambia la classe
    expect(classBias(lineStatsMon({ ...mon, lineBase: { ...mon.lineBase!, atk: 140, spa: 60 } }))).toBe('physical')
  })
  test('Laboratorio al massimo: per × max delle voci con statistica, sommate alla base', () => {
    const d = structuredClone(data)
    d.lab = [
      { key: 'dmg', name: 'E', desc: '', max: 8, stat: 'damage', per: 0.04 },
      { key: 'hp', name: 'R', desc: '', max: 8, stat: 'maxHp', per: 8 },
      { key: 'slot-move', name: '4', desc: '', max: 1 },
    ]
    expect(labMaxStats(d)).toEqual({ damage: expect.closeTo(0.32), maxHp: 64 })
    const mon = d.mons.find(m => m.key === 'eevee')!
    const off = baseStatsFor(buildWith({ level: 50 }), d, mon)
    const on = baseStatsFor(buildWith({ level: 50, labMax: true }), d, mon)
    expect(on.damage - off.damage).toBeCloseTo(0.32)
    expect(on.maxHp - off.maxHp).toBe(64)
  })
})

describe('vitamine (tabella del gioco)', () => {
  const vit = (k: string) => data.vitamins!.find(v => v.key === k)!
  test('add: per × livelli; mul: 1 + per × livelli; extra: 1 + mul × livelli', () => {
    expect(vitaminModsOf(vit('iron'), 4)).toEqual([{ stat: 'armor', add: 20 }])
    expect(vitaminModsOf(vit('protein'), 10)).toEqual([{ stat: 'physical', mul: expect.closeTo(2) }])
    expect(vitaminModsOf(vit('super-lure'), 2)).toEqual([{ stat: 'eliteSpawn', mul: expect.closeTo(1.36) }, { stat: 'eliteDamage', mul: expect.closeTo(1.1) }])
  })
  test('gruppo di mod a parte: si moltiplica con gli strumenti invece di sommarsi', () => {
    const b = buildWith({ monKey: 'machop', items: { 'muscle-band': 1 }, vitamins: { protein: 5 } })
    const r = collectEffects(b, data)
    expect(r.groups[3]).toEqual([{ stat: 'physical', mul: expect.closeTo(1.5) }])
    const mon = data.mons.find(m => m.key === 'machop')!
    const st = baseStatsFor(b, data, mon)
    expect(applyModGroups(st, r.groups).physical).toBeCloseTo((st.physical + 0.1) * 1.1 * 1.5) // Machop: mod per specie ×1,1
  })
  test('sconosciuta e Dado Trucado: non valutate, mai 0 silenzioso; eliteSpawn ora valutata dalla simulazione', () => {
    const r = collectEffects(buildWith({ vitamins: { nope: 2, 'loaded-dice': 3, 'super-lure': 1 } }), data)
    expect(r.unmodeled).toContainEqual({ source: 'vitamin:nope', reason: 'chiave sconosciuta nei dati di gioco' })
    expect(r.unmodeled).toContainEqual({ source: 'vitamin:loaded-dice', reason: expect.stringMatching(/Dado/) })
    expect(r.unmodeled.some(u => u.source === 'vitamin:super-lure')).toBe(false)
  })
  test('livelli 0 ignorati', () => {
    expect(collectEffects(buildWith({ vitamins: { protein: 0 } }), data).groups[3]).toEqual([])
  })
})

describe('passive e mod per specie', () => {
  const withPassive = (key: string) => ({ ...data, mons: data.mons.map(m => (m.key === 'eevee' ? { ...m, passive: key } : m)) })
  test('bonus di tipo della passiva (additivo) e danno subito', () => {
    const r = collectEffects(buildWith(), withPassive('thick-hide'))
    expect(r.typeBoost).toEqual({ fire: expect.closeTo(0.2) })
    expect(r.dmgTaken).toBeCloseTo(0.9)
    expect(r.unmodeled).toEqual([])
  })
  test('passiva con effetti a runtime: parte valutata applicata, resto "non valutato"', () => {
    const r = collectEffects(buildWith(), withPassive('overgrow-x'))
    expect(r.typeBoost).toEqual({ grass: expect.closeTo(0.1) })
    expect(r.unmodeled).toContainEqual({ source: 'overgrow-x', reason: expect.stringMatching(/runtime/) })
  })
  test('mod per specie nel gruppo della passiva; con passiva diversa non valgono; con la pioggia: quota della mappa', () => {
    const r = collectEffects(buildWith({ monKey: 'machop' }), data)
    expect(r.groups[1]).toEqual([{ stat: 'physical', mul: 1.1 }])
    const d = { ...data, speciesExtras: [
      { mon: 'bulbasaur', passive: 'photosynthesis', mods: [{ stat: 'healing' as const, mul: 1.2 }], rain: [{ stat: 'damage' as const, mul: 1.3 }] },
      { mon: 'bulbasaur', passive: 'other', mods: [{ stat: 'armor' as const, add: 99 }] },
    ] }
    const rb = collectEffects(buildWith({ monKey: 'bulbasaur' }), d)
    expect(rb.groups[1]).toEqual([{ stat: 'regen', add: 0.3 }, { stat: 'healing', mul: 1.2 }])
    expect(rb.unmodeled.some(u => u.source === 'photosynthesis')).toBe(false)
    // mappa con la pioggia in 1 zona su 3: ×1,3 → ×1,1 atteso
    const md = { ...d, maps: [{ ...data.maps![0]!, key: 'rainy', weather: ['clear', 'clear', 'rain'] }] }
    const rr = collectEffects(buildWith({ monKey: 'bulbasaur', map: 'rainy' }), md)
    expect(rr.groups[1]).toContainEqual({ stat: 'damage', mul: expect.closeTo(1.1, 6) })
  })
})

describe('danno subito dagli strumenti', () => {
  test('rage-candy-bar e fast-ball: ×1,1 ciascuno se nella build (anche fuori da KO); la Frenesí è una stima', () => {
    const d: GameData = { ...data, items: [...data.items, { key: 'fast-ball', name: 'Rapid Ball', desc: '', rarity: 1, mods: [{ stat: 'moveSpeed', mul: 1.08 }], max: 1 }] }
    expect(collectEffects(buildWith(), d, 'survival').dmgTaken).toBe(1)
    expect(collectEffects(buildWith({ items: { 'rage-candy-bar': 1 } }), d, 'survival').dmgTaken).toBeCloseTo(1.1)
    const both = collectEffects(buildWith({ items: { 'rage-candy-bar': 1, 'fast-ball': 1 } }), d, 'damage')
    expect(both.dmgTaken).toBeCloseTo(1.21)
    expect(both.unmodeled.some(u => u.source === 'fast-ball')).toBe(false)
    expect(both.estimatedSources).toContain('fast-ball')
  })
})
