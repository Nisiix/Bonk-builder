import { test, expect, expectTypeOf } from 'vitest'
import type { z } from 'zod'
import { gameDataSchema, PK_TYPES, STAT_KEYS } from '../../src/engine/schema'
import type { GameData, PkType, StatKey } from '../../src/engine/types'
import { fixtureData } from '../fixtures/game-data.fixture'

test('lo schema ricalca esattamente GameData', () => {
  expectTypeOf<z.infer<typeof gameDataSchema>>().toEqualTypeOf<GameData>()
  expectTypeOf<(typeof PK_TYPES)[number]>().toEqualTypeOf<PkType>()
  expectTypeOf<(typeof STAT_KEYS)[number]>().toEqualTypeOf<StatKey>()
  expect(PK_TYPES).toHaveLength(18); expect(STAT_KEYS).toHaveLength(39)
})

test('la fixture di test rispetta lo schema', () => {
  const r = gameDataSchema.safeParse(fixtureData)
  expect(r.error?.issues ?? []).toEqual([])
})

test('lo schema rifiuta dati malformati', () => {
  const bad = (patch: object) => gameDataSchema.safeParse({ ...fixtureData, ...patch }).success
  expect(bad({ items: [{ ...fixtureData.items[0], rarity: 7 }] })).toBe(false)
  expect(bad({ mons: [{ ...fixtureData.mons[0], types: ['grass', 'poison', 'fire'] }] })).toBe(false)
  expect(bad({ moves: [{ ...fixtureData.moves[0], cls: 'status' }] })).toBe(false)
  expect(bad({ items: [{ ...fixtureData.items[0], mods: [{ stat: 'typeBoost', add: 1 }] }] })).toBe(false)
  expect(bad({ items: [{ ...fixtureData.items[0], extra: 1 }] })).toBe(false)
  const { fire: _f, ...chart } = fixtureData.typeChart
  expect(bad({ typeChart: chart })).toBe(false)
  expect(bad({ dict: { a: 1 } })).toBe(false)
  expect(bad({ dict: undefined })).toBe(true)
})

test('la fixture contiene le chiavi usate dai test dei task successivi', () => {
  const mon = (k: string) => fixtureData.mons.find(m => m.key === k)
  expect(mon('bulbasaur')).toMatchObject({ types: ['grass', 'poison'], passive: 'photosynthesis' })
  expect(mon('bulbasaur')!.learnable).toEqual(expect.arrayContaining(['razor-leaf', 'solar-beam', 'vine-whip', 'sludge-bomb', 'tackle']))
  expect(mon('squirtle')).toMatchObject({ types: ['water'], passive: 'torrent-shell' })
  const keys = (xs: { key: string }[]) => xs.map(x => x.key)
  expect(keys(fixtureData.moves)).toEqual(expect.arrayContaining(['razor-leaf', 'solar-beam', 'vine-whip', 'sludge-bomb', 'tackle']))
  expect(fixtureData.fusions.find(f => f.key === 'fu-1')).toEqual({ key: 'fu-1', kind: 'signature', moves: ['razor-leaf', 'solar-beam'], type: 'grass', cls: 'special', cd: 3.4, power: 1, hits: 4.6, repeats: true, name: 'Rayo Floral', desc: expect.any(String) })
  expect(Object.keys(fixtureData.archetypes ?? {})).toEqual(expect.arrayContaining(['strike', 'wave', 'lob', 'fusion']))
  for (const kind of ['reaction', 'type', 'glitch']) expect(fixtureData.fusions.some(f => f.kind === kind)).toBe(true)
  expect(fixtureData.fusions.find(f => f.kind === 'reaction')!.pair).toBeDefined()
  expect(fixtureData.items.find(i => i.key === 'oran-berry')!.mods).toEqual([{ stat: 'maxHp', add: 15 }])
  expect(fixtureData.items.find(i => i.key === 'quick-powder')).toMatchObject({ mods: [{ stat: 'moveSpeed', mul: 1.07 }], max: 3 })
  expect(fixtureData.items.find(i => i.key === 'thick-club')).toMatchObject({ mods: [], max: 2 })
  expect(fixtureData.items.find(i => i.key === 'rage-candy-bar')).toMatchObject({ mods: [], max: 1 })
  expect(fixtureData.items.find(i => i.key === 'scope-lens')).toMatchObject({ name: 'Lente Mirino', mods: [{ stat: 'critChance' }] })
  expect(new Set(fixtureData.items.map(i => i.rarity))).toEqual(new Set([0, 1, 2, 3, 4]))
  expect(fixtureData.relics.some(r => Object.keys(r.params).length > 0)).toBe(true)
  expect(fixtureData.passives.find(p => p.key === 'photosynthesis')).toMatchObject({ name: 'Fotosintesi', hasTick: false })
  expect(fixtureData.passives.find(p => p.key === 'torrent-shell')).toMatchObject({ hasTick: true })
  expect(fixtureData.dict?.['Fotosíntesis']).toBe('Fotosintesi')
  expect(fixtureData.version).toBe('fixture')
})
