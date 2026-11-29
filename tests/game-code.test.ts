import { describe, expect, it } from 'vitest'
import { buildGameCode, decodeGameCode, encodeGameCode } from '../src/gameCode'
import type { GameIds } from '../src/gameCode'
import { GAME_BABIES, buildGameIds, detectBabies } from '../scripts/extract/game-ids'
import type { Build, FusionDef } from '../src/engine/types'

/** Codice provato nel gioco il 2026-11-29 (v0.10.42): importato, mostra la build di Meganium. */
const TESTED_IN_GAME = 'PBB1.eyJtIjoxNTIsInAiOltbNTIwLDMzOCw1NzIsMzQ1XSxbImNhbGNpdW0iLCJocC11cCJdLFsiZnUtMTUyIl0sWyJtaXJhY2xlLXNlZWQiLCJ3aXNlLWdsYXNzZXMiXSxbXSxbXV0sIm4iOiJQcm92YSBCb25rIGJ1aWxkZXIiLCJyIjpbImMtc2VlZCJdLCJvIjpbXSwiYSI6IkJvbmsgYnVpbGRlciIsImkiOltdLCJmIjoiIn0'

const ids: GameIds = {
  version: 'v0.10.42',
  members: { meganium: 152, chikorita: 152, charizard: 4 },
  moves: { 'grass-pledge': 520, 'frenzy-plant': 338, 'petal-blizzard': 572, 'magical-leaf': 345, flamethrower: 53, ember: 52, tackle: 33 },
}
const fusions = [
  { key: 'fu-152', kind: 'signature', moves: ['grass-pledge', 'frenzy-plant'], member: 152 },
  { key: 'fu-4', kind: 'signature', moves: ['ember', 'flamethrower'], member: 4 },
] as FusionDef[]

const meganium: Build = {
  monKey: 'meganium', level: 40,
  moves: ['grass-pledge', 'frenzy-plant', 'petal-blizzard', 'magical-leaf'],
  unions: [['grass-pledge', 'frenzy-plant']],
  items: { 'wise-glasses': 1, 'miracle-seed': 3, charcoal: 0 },
  relics: ['c-seed'],
  vitamins: { 'hp-up': 1, calcium: 3 },
}

describe('codice build del gioco', () => {
  it('riproduce il codice provato nel gioco', () => {
    const r = buildGameCode(meganium, { fusions }, ids, 'Prova Bonk builder')
    expect(r.ok && r.code).toBe(TESTED_IN_GAME)
    expect(r.ok && r.dropped).toEqual([])
  })

  it('si rilegge come fa il gioco, anche con testo intorno e accenti nella nota', () => {
    const r = buildGameCode(meganium, { fusions }, ids, 'Bonk builder · Sopravvivenza · Città Fiore')
    if (!r.ok) throw new Error(r.reason)
    expect(decodeGameCode(`ecco: ${r.code} ciao`)).toEqual(r.payload)
    expect(r.code).toMatch(/^PBB1\.[A-Za-z0-9_-]+$/)
    expect(decodeGameCode('PBB2.abc')).toBeNull()
    expect(decodeGameCode('PBB1.!!!')).toBeNull()
  })

  it('una fusione firma di un\'altra linea diventa una coppia di mosse da unire', () => {
    const b: Build = { ...meganium, monKey: 'charizard', moves: ['tackle', 'flamethrower'], unions: [['flamethrower', 'ember']] }
    const r = buildGameCode(b, { fusions }, ids)
    if (!r.ok) throw new Error(r.reason)
    expect(r.payload.p[2]).toEqual(['fu-4'])
    const other = buildGameCode({ ...b, monKey: 'meganium', unions: [['flamethrower', 'tackle']] }, { fusions }, ids)
    if (!other.ok) throw new Error(other.reason)
    expect(other.payload.p[2]).toEqual([])
    expect(other.payload.p[5]).toEqual([[33, 53]])
    // le mosse dell'Unione sono nel piano, prima delle altre
    expect(other.payload.p[0].slice(0, 2)).toEqual([53, 33])
  })

  it('rispetta i limiti del piano del gioco e segnala cosa resta fuori', () => {
    const many = { ...meganium, unions: [], vitamins: { a: 6, b: 5, c: 4, d: 3, e: 2, f: 1 }, relics: ['r1', 'r2', 'r3', 'r4'] }
    const r = buildGameCode(many, { fusions }, ids, 'x'.repeat(400))
    if (!r.ok) throw new Error(r.reason)
    expect(r.payload.p[1]).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(r.payload.r).toEqual(['r1', 'r2', 'r3'])
    expect(r.payload.n).toHaveLength(300)
    expect(r.dropped).toEqual(['vitamin:f', 'r4'])
  })

  it('senza identificativi non genera un codice sbagliato', () => {
    expect(buildGameCode(meganium, { fusions }, null).ok).toBe(false)
    expect(buildGameCode({ ...meganium, monKey: 'mew' }, { fusions }, ids).ok).toBe(false)
    const r = buildGameCode({ ...meganium, moves: ['solar-beam'] }, { fusions }, ids)
    expect(r.ok ? '' : r.reason).toContain('solar-beam')
  })

  it('il codice codifica il JSON in base64url senza padding', () => {
    const code = encodeGameCode({ m: 1, p: [[], [], [], [], [], []], o: [], a: '', i: [], f: '' })
    expect(code).not.toContain('=')
    expect(decodeGameCode(code)?.m).toBe(1)
  })
})

describe('identificativi del gioco', () => {
  const species = [
    { id: 25, key: 'pikachu', evoFrom: 172 }, { id: 26, key: 'raichu', evoFrom: 25 }, { id: 172, key: 'pichu', evoFrom: null },
    { id: 175, key: 'togepi', evoFrom: null }, { id: 176, key: 'togetic', evoFrom: 175 },
    { id: 208, key: 'steelix', evoFrom: 95 }, { id: 95, key: 'onix', evoFrom: null },
    { id: 251, key: 'celebi', evoFrom: null }, { id: 470, key: 'leafeon', evoFrom: 133 },
  ]
  const data = {
    version: 'v1',
    mons: ['pikachu', 'raichu', 'togetic', 'steelix', 'celebi'].map(key => ({ key })),
    moves: [{ key: 'tackle' }, { key: 'nuova' }],
  } as Parameters<typeof buildGameIds>[0]

  it('la linea risale come root del gioco: non ai baby, sì a Togepi e alle forme di Johto', () => {
    const { ids: out, warnings } = buildGameIds(data, species, [{ id: 33, key: 'tackle' }])
    expect(out.members).toEqual({ pikachu: 25, raichu: 25, togetic: 175, steelix: 95, celebi: 251 })
    expect(out.moves).toEqual({ tackle: 33 })
    expect(warnings.join()).toContain('nuova')
  })

  it('rilegge dai bundle l\'elenco dei baby', () => {
    expect(detectBabies(['x=new Set([1,2]),le=new Set([172,173,174,236,238,239,240]),y=1'])).toEqual([...GAME_BABIES])
    expect(detectBabies(['nulla'])).toBeNull()
  })
})
