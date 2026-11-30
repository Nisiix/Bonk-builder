import { describe, test, expect } from 'vitest'
import { CURSED_ALTAR, FOSSILS, GENGAR } from '../../data/map-elements'
import { applyModGroups, collectEffects } from '../../src/engine/effects'
import { chooseMapPicks, elementCounts, mapAdviceOf, withMapPicks } from '../../src/engine/mapchoices'
import { mapModsOf, resolveBuild } from '../../src/engine/mapmods'
import { buildStats, economyOf, scoreTotal } from '../../src/engine/objectives'
import { optimize } from '../../src/engine/optimizer'
import type { Build, GameData } from '../../src/engine/types'
import { buildSchema } from '../../src/build-schema'
import { farmFixture, fixtureData } from '../fixtures/game-data.fixture'

const map = fixtureData.maps![0]!.key
const base: Build = {
  monKey: 'bulbasaur', level: 20, map, labMax: true, moves: ['razor-leaf', 'solar-beam', 'vine-whip'], unions: [],
  items: { 'muscle-band': 2 }, relics: [], vitamins: {},
}
const stat = (data: GameData, k: 'physical' | 'maxHp' | 'damage') => (b: Build) => buildStats(b, data, 'damage')?.[k] ?? 0

describe('Elementi della mappa: tabella del gioco e mod', () => {
  test('numeri del gioco', () => {
    expect(GENGAR.mods).toEqual([{ stat: 'difficulty', mul: 1.2 }, { stat: 'xpGain', mul: 1.25 }, { stat: 'gold', mul: 1.25 }])
    expect(CURSED_ALTAR.mods).toEqual([{ stat: 'enemyAmount', mul: 1.15 }, { stat: 'difficulty', mul: 1.1 }])
    expect([FOSSILS.helix.maxHp, FOSSILS.dome.maxHp, FOSSILS.amber.maxHp]).toEqual([0.85, 0.8, 0.75])
    expect(FOSSILS.dome).toMatchObject({ min: 4, mult: 1.5, offers: 3 })
  })
  test('gruppo dei mod temporanei: Gengar si somma (+20% a zona), i fossili moltiplicano i PS', () => {
    const mods = mapModsOf([{ gengar: 1, fossil: 'dome' }, { gengar: 1, fossil: 'dome' }])
    expect(mods.find(m => m.key === 'gengar')!.mods[0]).toEqual({ stat: 'difficulty', mul: 1.4 })
    expect(mods.find(m => m.key === 'fossile-dome')!.mods[0]!.mul).toBeCloseTo(0.64)
    const e = collectEffects({ ...base, mapPicks: [{ gengar: 2 }] }, fixtureData, 'damage')
    const s = applyModGroups({ difficulty: 1 } as never, e.groups) as unknown as { difficulty: number }
    expect(s.difficulty).toBeCloseTo(1.4)
  })
  test('quanti per tratto: classica per zona, senza fine coi Ditto che ricompaiono dopo 150 s', () => {
    expect(elementCounts({ classic: 1, endless: 2, respawn: 150 }, 280, false)).toEqual([1, 1, 1])
    expect(elementCounts({ classic: 1, endless: 2, respawn: 150 }, 280, true, 900, 600)).toEqual([2 * (1 + 600 / 150), 2 * (300 / 150), 0])
  })
})

describe('Ditto: la copia migliore', () => {
  const b: Build = { ...base, items: { 'muscle-band': 1, 'oran-berry': 1, 'quick-powder': 3 } }
  test('copia lo strumento che fa salire di più il punteggio, mai uno al massimo', () => {
    const forDamage = chooseMapPicks(b, fixtureData, 'damage', { score: stat(fixtureData, 'physical') })
    expect(forDamage.picks[0]!.ditto).toEqual(['muscle-band'])
    const forHp = chooseMapPicks(b, fixtureData, 'damage', { score: stat(fixtureData, 'maxHp') })
    expect(forHp.picks[0]!.ditto).toEqual(['oran-berry'])
    // Polvere Veloce è al massimo (3): mai copiata
    expect(forHp.picks.flatMap(z => z.ditto ?? [])).not.toContain('quick-powder')
    expect(forDamage.advice.choices.find(c => c.key === 'ditto')).toMatchObject({ verdict: 'si', items: ['muscle-band'] })
  })
  test('fase per fase: Ditto copia solo strumenti che la fase ha già', () => {
    // la fase d'inizio ha solo la Baya Aranja: nella zona 1 niente Cinta Fuerte anche se fa salire di più il danno
    const phaseBuilds: Build[] = [{ ...b, items: { 'oran-berry': 1 } }, b]
    const ch = chooseMapPicks(b, fixtureData, 'damage', { score: stat(fixtureData, 'physical'), phaseBuilds })
    expect(ch.picks[0]?.ditto ?? []).not.toContain('muscle-band')
    // senza le fasi, nella zona 1 la copia è la Cinta Fuerte della build finale
    expect(chooseMapPicks(b, fixtureData, 'damage', { score: stat(fixtureData, 'physical') }).picks[0]!.ditto).toEqual(['muscle-band'])
  })
  test('le copie entrano negli strumenti fino al massimo e non si contano due volte', () => {
    const withCopies = withMapPicks(b, [{ ditto: ['muscle-band'] }, { ditto: ['muscle-band'] }, { ditto: ['muscle-band', 'quick-powder'] }])
    const r = resolveBuild(withCopies, fixtureData)
    expect(r.items['muscle-band']).toBe(3) // massimo 3
    expect(r.items['quick-powder']).toBe(3)
    expect(resolveBuild(r, fixtureData).items).toEqual(r.items)
    expect(scoreTotal(withCopies, fixtureData, 'damage')).toBeCloseTo(scoreTotal({ ...b, items: r.items }, fixtureData, 'damage'), 10)
  })
})

describe('Altare di Gengar: dipende dalla difficoltà', () => {
  test('KO: sì a Normale, meno a Incubo (più esperienza contro nemici più forti)', () => {
    const data = farmFixture()
    const at = (tier: number) => {
      const b: Build = { ...base, difficulty: tier }
      return chooseMapPicks(b, data, 'damage', { score: x => scoreTotal(x, data, 'damage'), levelOf: x => economyOf(x, data, 'damage')?.level ?? null })
    }
    const easy = at(0), hard = at(2)
    expect(easy.picks.some(z => z.gengar)).toBe(true)
    expect(easy.advice.choices.find(c => c.key === 'gengar')!.verdict).toBe('si')
    // a Incubo non nella prima zona (con gli strumenti a caso delle zone prima la build regge Gengar più avanti)
    expect(hard.picks[0]!.gengar).toBeUndefined()
    expect(easy.picks.filter(z => z.gengar).length).toBeGreaterThan(hard.picks.filter(z => z.gengar).length)
  })
  test('senza fine: niente Gengar (solo partita classica)', () => {
    const r = chooseMapPicks(base, fixtureData, 'survival', { score: x => scoreTotal(x, fixtureData, 'survival'), endlessSec: 900, endlessPhaseSecs: 600 })
    expect(r.advice.choices.some(c => c.key === 'gengar')).toBe(false)
    expect(r.picks.some(z => z.gengar)).toBe(false)
  })
})

describe('Rovine del Fossile: Domo o niente', () => {
  test('Domo se la benedizione vale più dei PS persi; niente se contano solo i PS', () => {
    const dmg = chooseMapPicks(base, fixtureData, 'damage', { score: stat(fixtureData, 'damage') })
    expect(dmg.picks[0]!.fossil).toBe('dome')
    expect(Object.keys(dmg.picks[0]!.dome!).length).toBeGreaterThan(0)
    expect(dmg.advice.choices.find(c => c.key === 'fossile')).toMatchObject({ verdict: 'si', option: 'dome' })
    const hp = chooseMapPicks(base, fixtureData, 'damage', { score: stat(fixtureData, 'maxHp') })
    expect(hp.picks.every(z => !z.fossil)).toBe(true)
    expect(hp.advice.choices.find(c => c.key === 'fossile')!.verdict).toBe('no')
    // la benedizione del Domo e i PS persi passano dagli effetti della build
    const s0 = buildStats(base, fixtureData, 'damage')!, s1 = buildStats(withMapPicks(base, dmg.picks.slice(0, 1)), fixtureData, 'damage')!
    expect(s1.maxHp).toBeLessThan(s0.maxHp)
  })
  test('premi non valutati: «non valutato», mai 0 (sfida nello Speedrun); strumenti a caso, alleato e Forma Massima valutati', () => {
    const a = mapAdviceOf([], false, { gengar: [1, 1, 1], altar: [1, 1, 1], balls: [2, 2, 2], fossil: [1, 1, 1] })
    expect(a.choices.find(c => c.key === 'altare-maledetto')!.verdict).toBe('no')
    const sp = mapAdviceOf([], false, { gengar: [1, 1, 1], altar: [1, 1, 1], balls: [2, 2, 2], fossil: [1, 1, 1], challenge: [2, 2, 2], power: [1, 1, 1], speed: true })
    expect(sp.choices.find(c => c.key === 'altare-sfida')!.verdict).toBe('non-valutato')
    expect(sp.choices.find(c => c.key === 'altare-potere')!.verdict).toBe('no')
    expect(a.unmodeled.some(u => u.includes('Aerodactyl'))).toBe(true)
  })
})

describe('Ottimizzatore: elementi della mappa nella build e nelle fasi', () => {
  test('il piano porta il consiglio e la build salvata gli elementi presi', () => {
    const r = optimize(fixtureData, { monKey: 'bulbasaur', objective: 'damage', level: 20, fourthSlot: false, map, beamWidth: 8, profile: 'fast' })
    expect(r.mapAdvice).not.toBeNull()
    expect(r.mapAdvice!.choices.map(c => c.key)).toContain('ditto')
    const saved = buildSchema.parse(JSON.parse(JSON.stringify(r.build)))
    expect(saved.mapPicks).toEqual(r.build.mapPicks)
    if (r.build.mapPicks?.[0]?.ditto?.length) expect(r.phases[0]!.notes.some(n => n.startsWith('Ditto'))).toBe(true)
  })
})
