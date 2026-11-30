import { describe, test, expect } from 'vitest'
import { ARMOR_IS_ESTIMATED, FUSION_IS_ESTIMATED, damageTakenFraction, fusionDps, moveDps } from '../../src/engine/combat'
import {
  LEADERBOARD_MODE, LEECH_BUDGET_PER_SEC, OBJECTIVE_WEIGHTS, PCT_REGEN_ITEMS, WINDOW_SECONDS,
  buildStats, evaluate, phasedRun, scoreTotal, sustainedEhp, validUnions, withPhasedRun,
} from '../../src/engine/objectives'
import type { Build, GameData, MoveDef, Objective } from '../../src/engine/types'
import { fixtureData as data } from '../fixtures/game-data.fixture'

const b: Build = {
  monKey: 'bulbasaur', level: 5,
  moves: ['razor-leaf', 'solar-beam', 'tackle'],
  unions: [['razor-leaf', 'solar-beam']],
  items: { 'oran-berry': 2, 'rage-candy-bar': 1, 'muscle-band': 1 },
  relics: ['ancient-amber'],
  vitamins: { protein: 2 },
}

describe('obiettivi', () => {
  test('pesi (sommano a 1) e classifiche del gioco', () => {
    expect(OBJECTIVE_WEIGHTS).toEqual({
      speed: { dps: 0.7, ehp: 0.3, clear: 0 },
      damage: { dps: 0.05, ehp: 0.15, clear: 0.8 },
      survival: { dps: 0.1, ehp: 0.75, clear: 0.15 },
    })
    for (const w of Object.values(OBJECTIVE_WEIGHTS)) expect(w.dps + w.ehp + w.clear).toBeCloseTo(1)
    expect(LEADERBOARD_MODE).toEqual({ survival: ['endless'], speed: ['fast', 'nightmare'], damage: ['kills'] })
  })

  test('survival premia l\'armatura più di damage', () => {
    const plus: Build = { ...b, vitamins: { ...b.vitamins, iron: 4 } }
    const gain = (o: Objective) => evaluate(plus, data, o).total - evaluate(b, data, o).total
    expect(gain('survival')).toBeGreaterThan(gain('damage'))
    expect(gain('damage')).toBeGreaterThan(0)
  })

  test('la velocità di movimento non conta per nessun obiettivo (il tragitto non è valutato)', () => {
    const plus: Build = { ...b, vitamins: { ...b.vitamins, carbos: 4 } }
    const gain = (o: Objective) => evaluate(plus, data, o).total - evaluate(b, data, o).total
    for (const o of ['speed', 'damage', 'survival'] as const) {
      expect(gain(o)).toBeCloseTo(0)
      expect(evaluate({ ...plus, map: 'prato' }, data, o).total - evaluate({ ...b, map: 'prato' }, data, o).total).toBeCloseTo(0)
    }
  })

  test('contributi ordinati e con etichetta italiana', () => {
    const r = evaluate(b, data, 'damage')
    for (let i = 1; i < r.contributions.length; i++) expect(r.contributions[i - 1].delta).toBeGreaterThanOrEqual(r.contributions[i].delta)
    const labels = r.contributions.map(c => c.label)
    expect(labels).toContain('Mossa: Foglielama')
    expect(labels).toContain('Unione: Foglielama + Rayo Solar ·ES → Raggio Floreale')
    expect(labels).toContain('Strumento: Bacca Arancia')
    expect(labels).toContain('Reliquia: Ámbar Antiguo ·ES')
    expect(labels).toContain('Passiva: Fotosintesi')
    expect(labels).toContain('Vitamina: Proteina')
    expect(r.contributions.find(c => c.source === 'razor-leaf')!.delta).toBeGreaterThan(0)
  })

  test('estimated riflette armatura/fusioni stimate', () => {
    expect(ARMOR_IS_ESTIMATED).toBe(false)
    expect(evaluate(b, data, 'survival').estimated).toBe(FUSION_IS_ESTIMATED) // b ha un'Unione
    expect(evaluate({ ...b, unions: [] }, data, 'survival').estimated).toBe(false)
  })

  test('estimatedSources: effetti speciali con costanti provvisorie', () => {
    // + miglioramenti dei livelli (2 statistiche a caso per livello): valore atteso, quindi stima
    expect(evaluate(b, data, 'damage').estimatedSources).toEqual(['rage-candy-bar', 'tackle', 'razor-leaf+solar-beam'])
    expect(evaluate(b, data, 'survival').estimatedSources).toEqual(['rage-candy-bar', 'tackle', 'razor-leaf+solar-beam'])
    const noArch: GameData = { ...data, archetypes: undefined }
    expect(evaluate(b, noArch, 'survival').estimatedSources).toEqual(['rage-candy-bar'])
    expect(evaluate(b, noArch, 'survival').unmodeled).toContainEqual({ source: 'tackle', reason: 'miglioramenti dei livelli non valutati: archetipo senza lista nei dati' })
  })

  test('deterministico', () => expect(evaluate(b, data, 'speed')).toEqual(evaluate(b, data, 'speed')))

  test('unmodeled: effetto condizionale; l\'Unione valida è valutata (fusione)', () => {
    const d: GameData = { ...data, items: [...data.items, { key: 'mistero', name: 'x', desc: '', rarity: 1, mods: [], max: 1 }] }
    const u = evaluate({ ...b, items: { ...b.items, mistero: 1 } }, d, 'survival').unmodeled
    expect(u.some(x => x.source === 'mistero')).toBe(true)
    // Caramelo Furia: valutato coi PS simulati in ogni modalità
    for (const o of ['damage', 'survival'] as const) expect(evaluate(b, data, o).unmodeled.some(x => x.source === 'rage-candy-bar')).toBe(false)
    expect(u.some(x => x.source === 'razor-leaf+solar-beam')).toBe(false)
  })

  test('mon bilanciato senza passiva funziona', () => {
    const r = evaluate({ monKey: 'eevee', level: 1, moves: ['tackle'], unions: [], items: {}, relics: [], vitamins: {} }, data, 'survival')
    expect(Number.isFinite(r.total)).toBe(true)
    expect(r.axes.dps).toBeGreaterThan(0)
    expect(r.contributions.map(c => c.label)).toEqual(['Mossa: Placaje ·ES'])
  })

  test('mossa sconosciuta: non valutata, senza crash', () => {
    const r = evaluate({ ...b, moves: ['tackle', 'nope'], unions: [] }, data, 'damage')
    expect(r.unmodeled.some(x => x.source === 'nope')).toBe(true)
  })

  test('unione con mosse fuori dalla build: non valutata', () => {
    const r = evaluate({ ...b, moves: ['tackle'] }, data, 'damage')
    expect(r.unmodeled).toContainEqual({ source: 'razor-leaf+solar-beam', reason: 'Unione con mosse non presenti nella build: non valutata' })
  })

  test('scoreTotal coincide con evaluate().total', () => {
    for (const o of ['survival', 'speed', 'damage'] as Objective[]) expect(scoreTotal(b, data, o)).toBe(evaluate(b, data, o).total)
  })
})

describe('mappa e Laboratorio', () => {
  test('enemyMixOf: tipi dei nemici noti, pesi normalizzati; nemici sconosciuti ignorati', async () => {
    const { enemyMixOf } = await import('../../src/engine/objectives')
    const mix = enemyMixOf(data, 'prato')!
    expect(mix).toEqual([{ types: ['grass', 'poison'], w: expect.closeTo(2 / 3) }, { types: ['water'], w: expect.closeTo(1 / 3) }])
    expect(enemyMixOf(data, 'boh')).toBeNull()
  })
  test('la mappa cambia il punteggio (efficacia e debolezze); mappa sconosciuta → non valutata', () => {
    const neutral = evaluate(b, data, 'damage')
    const onMap = evaluate({ ...b, map: 'prato' }, data, 'damage')
    expect(onMap.axes.dps).not.toBeCloseTo(neutral.axes.dps)
    expect(onMap.axes.ehp).not.toBeCloseTo(neutral.axes.ehp)
    expect(evaluate({ ...b, map: 'boh' }, data, 'damage').unmodeled.map(u => u.source)).toContain('boh')
  })
  test('Laboratorio al massimo: più danno e PS', () => {
    const off = evaluate(b, data, 'survival')
    const on = evaluate({ ...b, labMax: true }, data, 'survival')
    expect(on.axes.dps).toBeGreaterThan(off.axes.dps)
    expect(on.axes.ehp).toBeGreaterThan(off.axes.ehp)
  })
})

describe('fusioni nella build (gioco)', () => {
  const mv = (k: string): MoveDef => data.moves.find(m => m.key === k)!
  const fu1 = data.fusions.find(f => f.key === 'fu-1')!
  const plain: Build = { monKey: 'eevee', level: 50, moves: ['razor-leaf', 'solar-beam', 'tackle'], unions: [], items: {}, relics: [], vitamins: {} }
  test('le mosse d\'origine smettono di sparare: spara solo la fusione', () => {
    const fused: Build = { ...plain, unions: [['razor-leaf', 'solar-beam']] }
    const s = buildStats(fused, data, 'damage')!
    const ctx = { typeChart: data.typeChart, monTypes: ['normal' as const], adaptability: false, dmgMul: s.eliteDamage, archetypes: data.archetypes, single: true }
    // la Ultimate (uguale con o senza mosse) si toglie con la stessa build senza mosse
    const ult = evaluate({ ...fused, moves: [], unions: [] }, data, 'damage').axes.dps
    expect(evaluate(fused, data, 'damage').axes.dps - ult).toBeCloseTo(fusionDps(fu1, mv('razor-leaf'), mv('solar-beam'), s, ctx) + moveDps(mv('tackle'), s, ctx))
  })
  test('la stessa fusione non si crea due volte (tranne la glitch); mossa in due Unioni rifiutata', () => {
    const d: GameData = { ...data, moves: [...data.moves, { ...mv('razor-leaf'), key: 'razor-2' }, { ...mv('solar-beam'), key: 'solar-2' }] }
    // le copie non sono nella firma: Planta + Planta → fusione di tipo; due volte la stessa → la seconda rifiutata
    const twice: Build = { ...plain, moves: ['razor-leaf', 'vine-whip', 'razor-2', 'solar-2'], unions: [['razor-leaf', 'vine-whip'], ['razor-2', 'solar-2']] }
    const un: { source: string; reason: string }[] = []
    expect(validUnions(twice, d, un).map(u => u.fusion.key)).toEqual(['ty-grass'])
    expect(un).toContainEqual({ source: 'razor-2+solar-2', reason: 'fusione già creata: il gioco non la ripete' })
    const glitch: Build = { ...plain, moves: ['tackle', 'bite', 'quick-attack', 'karate-chop'], unions: [['tackle', 'bite'], ['quick-attack', 'karate-chop']] }
    expect(validUnions(glitch, data).map(u => u.fusion.key)).toEqual(['glitch', 'glitch'])
    const overlap: Build = { ...plain, unions: [['razor-leaf', 'solar-beam'], ['solar-beam', 'tackle']] }
    expect(validUnions(overlap, data)).toHaveLength(1)
  })
})

describe('assi del punteggio', () => {
  const plain: Build = { monKey: 'eevee', level: 50, moves: ['tackle', 'ember'], unions: [], items: {}, relics: [], vitamins: {} }
  test('dps = boss × danno a élite e boss; clear = DPS sulle ondate × area', () => {
    const r = evaluate(plain, data, 'damage')
    const lure = evaluate({ ...plain, vitamins: { 'super-lure': 2 } }, data, 'damage')
    expect(lure.axes.dps / r.axes.dps).toBeCloseTo(1.1)
    expect(lure.axes.clear).toBeCloseTo(r.axes.clear)
    const d = { ...data, items: [...data.items, { key: 'big', name: 'x', desc: '', rarity: 1 as const, mods: [{ stat: 'area' as const, mul: 1.5 }], max: 1 }] }
    const big = evaluate({ ...plain, items: { big: 1 } }, d, 'damage')
    expect(big.axes.clear / r.axes.clear).toBeCloseTo(1.5)
    expect(big.axes.dps).toBeCloseTo(r.axes.dps)
  })
  test('sulla mappa i boss contano per il DPS, tutti i nemici per le ondate', () => {
    // prato: boss squirtle (Acqua), nemici Planta/Veleno e Acqua; Ascuas (Fuoco) è poco efficace sui boss
    const fire: Build = { ...plain, moves: ['ember'], map: 'prato' }
    // senza la Ultimate (la stessa build senza mosse): solo Ascuas
    const moves = (b: Build) => { const r = evaluate(b, data, 'damage').axes, u = evaluate({ ...b, moves: [] }, data, 'damage').axes; return { dps: r.dps - u.dps, clear: r.clear - u.clear } }
    const r = moves(fire)
    const neutral = moves({ ...fire, map: undefined })
    expect(r.dps / neutral.dps).toBeCloseTo(0.8)
    expect(r.clear / neutral.clear).toBeGreaterThan(0.8)
  })
})

describe('PS effettivi con recupero (sustainedEhp)', () => {
  const mon = data.mons.find(m => m.key === 'eevee')!
  const plain: Build = { monKey: 'eevee', level: 50, moves: [], unions: [], items: {}, relics: [], vitamins: {} }
  const s0 = buildStats(plain, data, 'survival')!
  const s = { ...s0, regen: 0, lifesteal: 0, shieldMax: 0 }
  const taken = damageTakenFraction(s)
  test('senza recupero: (PS + scudo) / danno che arriva', () => {
    expect(sustainedEhp(plain, data, mon, s, 1, 0, 0)).toBeCloseTo(s.maxHp / taken)
    expect(sustainedEhp(plain, data, mon, { ...s, shieldMax: 30 }, 1, 0, 0)).toBeCloseTo((s.maxHp + 30) / taken)
    expect(sustainedEhp(plain, data, mon, s, 0.8, 0, 0)).toBeCloseTo(s.maxHp / taken / 0.8)
  })
  test('rigenerazione × cura per WINDOW_SECONDS', () => {
    expect(WINDOW_SECONDS).toBe(60)
    expect(sustainedEhp(plain, data, mon, { ...s, regen: 2, healing: 1.5 }, 1, 0, 0)).toBeCloseTo((s.maxHp + 60 * 3) / taken)
  })
  test('robo di vita: probabilità per colpo × (1 + 0,5% PS), budget 5% PS/s condiviso con i drenaggi', () => {
    const one = sustainedEhp(plain, data, mon, { ...s, lifesteal: 0.1 }, 1, 2, 0)
    expect(one).toBeCloseTo((s.maxHp + 60 * 2 * 0.1 * (1 + 0.005 * s.maxHp)) / taken)
    const capped = sustainedEhp(plain, data, mon, { ...s, lifesteal: 1 }, 1, 1000, 1000)
    expect(capped).toBeCloseTo((s.maxHp + 60 * LEECH_BUDGET_PER_SEC * s.maxHp) / taken)
    expect(sustainedEhp(plain, data, mon, s, 1, 0, 1)).toBeCloseTo((s.maxHp + 60) / taken)
  })
  test('strumenti che rigenerano una % dei PS (Poción, Restos, Cascabel Alivio)', () => {
    expect(PCT_REGEN_ITEMS).toEqual({ potion: 0.0008, leftovers: 0.0015, 'soothe-bell': 0.0005 })
    const withRestos = sustainedEhp({ ...plain, items: { leftovers: 2 } }, data, mon, s, 1, 0, 0)
    expect(withRestos).toBeCloseTo((s.maxHp + 60 * 2 * 0.0015 * s.maxHp) / taken)
  })
  test('sulla mappa: × tipo dei nemici in arrivo', () => {
    // Squirtle (Acqua) sul prato: nemici Planta (×1,35) per 2/3 e Acqua (×0,8) per 1/3
    const sq = data.mons.find(m => m.key === 'squirtle')!
    const onMap = sustainedEhp({ ...plain, map: 'prato' }, data, sq, s, 1, 0, 0)
    expect(onMap).toBeCloseTo(s.maxHp / taken / (2 / 3 * 1.35 + 1 / 3 * 0.8))
  })
})

describe('regole della Macchina di Bill e del round 2', () => {
  const base: Build = { monKey: 'eevee', level: 40, moves: [], unions: [], items: {}, relics: [], vitamins: {} }
  test('una Macchina di Bill per zona: al massimo 3 Unioni', async () => {
    const { MAX_UNIONS } = await import('../../src/engine/objectives')
    expect(MAX_UNIONS).toBe(3)
    const b: Build = {
      ...base,
      moves: ['razor-leaf', 'solar-beam', 'water-gun', 'bite', 'ember', 'bubble', 'tackle', 'karate-chop'],
      unions: [['razor-leaf', 'solar-beam'], ['water-gun', 'bite'], ['ember', 'bubble'], ['tackle', 'karate-chop']],
    }
    const un: { source: string; reason: string }[] = []
    expect(validUnions(b, data, un).map(u => u.key)).toEqual(['razor-leaf+solar-beam', 'water-gun+bite', 'ember+bubble'])
    expect(un).toContainEqual({ source: 'tackle+karate-chop', reason: 'una Macchina di Bill per zona: al massimo 3 Unioni' })
  })
  test('mosse di clima o potenziamento: si fondono solo nella fusione firma', () => {
    const b: Build = { ...base, moves: ['growth', 'tackle'], unions: [['growth', 'tackle']] }
    const un: { source: string; reason: string }[] = []
    expect(validUnions(b, data, un)).toEqual([])
    expect(un).toContainEqual({ source: 'growth+tackle', reason: 'mossa di clima o potenziamento: si fonde solo nella fusione firma' })
    const sig: GameData = { ...data, fusions: [...data.fusions, { key: 'fu-9', kind: 'signature', moves: ['growth', 'tackle'], type: 'grass', cls: 'special', cd: 3, power: 1, hits: 2, name: 'Prueba', desc: 'Fusión de prueba.' }] }
    expect(validUnions(b, sig).map(u => u.fusion.key)).toEqual(['fu-9'])
  })
  test('stati con danno nel tempo (bruciatura, veleno, maledizione): valutati come stima, non più «non valutati»', () => {
    const r = evaluate({ ...base, moves: ['ember'] }, data, 'damage')
    expect(r.unmodeled.some(u => u.source === 'ember')).toBe(false)
    expect(r.estimatedSources).toContain('ember')
    // senza archetipi (nessun miglioramento atteso) resta stima solo la mossa con lo stato
    const noArch = { ...data, archetypes: undefined }
    expect(evaluate({ ...base, moves: ['tackle'] }, noArch, 'damage').estimatedSources).not.toContain('tackle')
    expect(evaluate({ ...base, moves: ['ember'] }, noArch, 'damage').estimatedSources).toContain('ember')
  })
  test('Speedrun: con la mappa il tempo della corsa viene dalle lotte con i boss; senza mappa i pesi', async () => {
    const { SPEED_UNMODELED } = await import('../../src/engine/pressure')
    const one: Build = { ...base, moves: ['tackle'] }
    const noMap = evaluate(one, data, 'speed')
    expect(noMap.runSec).toBeUndefined()
    const onMap = evaluate({ ...one, map: 'prato' }, data, 'speed')
    expect(onMap.runSec).toBeGreaterThan(0)
    expect(onMap.unmodeled.map(u => u.reason)).toEqual(expect.arrayContaining([...SPEED_UNMODELED]))
    for (const o of ['damage', 'survival'] as const) {
      expect(evaluate({ ...one, map: 'prato' }, data, o).unmodeled.some(u => SPEED_UNMODELED.includes(u.reason))).toBe(false)
    }
    // più DPS sui boss (danno a élite e jefes), corsa più corta
    const elite: GameData = { ...data, items: [...data.items, { key: 'mirino', name: 'Mirino', rarity: 1, desc: '', mods: [{ stat: 'eliteDamage', mul: 3 }], max: 1 }] }
    const plus = evaluate({ ...one, map: 'prato', items: { mirino: 1 } }, elite, 'speed')
    expect(plus.runSec!).toBeLessThan(evaluate({ ...one, map: 'prato' }, elite, 'speed').runSec!)
  })
  test('pulizia delle ondate: DPS × area della statistica × area della mossa (miglioramenti attesi)', () => {
    const one = evaluate({ ...base, moves: ['tackle'] }, data, 'damage').axes
    const noArch = evaluate({ ...base, moves: ['tackle'] }, { ...data, archetypes: undefined }, 'damage').axes
    // con la lista di Placaje (area tra i miglioramenti) la pulizia cresce più del DPS
    expect(one.clear / one.dps).toBeGreaterThan(noArch.clear / noArch.dps)
  })
})

describe('livello di ogni mossa (Build.moveLevels)', () => {
  const base: Build = { monKey: 'eevee', level: 40, moves: ['tackle'], unions: [], items: {}, relics: [], vitamins: {} }
  test('più livello, più danno; assente = livello 8; fuori intervallo limitato a 1–8', async () => {
    const { moveLevelOf } = await import('../../src/engine/objectives')
    const dps = (lv?: number) => evaluate({ ...base, ...(lv ? { moveLevels: { tackle: lv } } : {}) }, data, 'damage').axes.dps
    for (let l = 2; l <= 8; l++) expect(dps(l)).toBeGreaterThan(dps(l - 1))
    expect(dps()).toBeCloseTo(dps(8))
    expect(moveLevelOf({ moveLevels: { tackle: 12 } }, 'tackle')).toBe(8)
    expect(moveLevelOf({ moveLevels: { tackle: 0 } }, 'tackle')).toBe(1)
    expect(moveLevelOf({}, 'tackle')).toBe(8)
  })
  test('la Macchina di Bill fonde solo mosse al livello 8', () => {
    const b: Build = { ...base, moves: ['razor-leaf', 'solar-beam'], unions: [['razor-leaf', 'solar-beam']], moveLevels: { 'solar-beam': 7 } }
    const un: { source: string; reason: string }[] = []
    expect(validUnions(b, data, un)).toEqual([])
    expect(un).toContainEqual({ source: 'razor-leaf+solar-beam', reason: 'la Macchina di Bill fonde solo mosse al livello 8' })
    expect(validUnions({ ...b, moveLevels: {} }, data).length).toBe(1)
  })
})

describe('partita a fasi (Inizio, Metà, Fine)', () => {
  const fin: Build = { monKey: 'bulbasaur', level: 40, map: 'prato', moves: ['razor-leaf', 'solar-beam'], unions: [['razor-leaf', 'solar-beam']], items: {}, relics: [], vitamins: { calcium: 10 } }
  const early: Build = { ...fin, level: 5, unions: [], moves: ['razor-leaf'], vitamins: {} }
  test('fasi uguali alla build finale: stesso punteggio della build finale da subito', () => {
    for (const o of ['damage', 'survival'] as const) {
      const p = phasedRun(fin, [fin, fin], data, o)!
      expect(p.total).toBeCloseTo(evaluate(fin, data, o).total, 6)
    }
  })
  test('KO: Inizio e Metà più deboli contano (meno KO); Sopravvivenza: i primi stageSeconds s con Inizio', () => {
    const all = evaluate(fin, data, 'damage')
    const p = phasedRun(fin, [early, early], data, 'damage')!
    expect(p.run.kos).toBeLessThan(all.kos!)
    const s = withPhasedRun(all, p)
    expect([s.total, s.kos, s.completed]).toEqual([p.total, p.run.kos, p.run.completed])
    expect(s.contributions).toEqual(all.contributions)
    const surv = phasedRun(fin, [early, early], data, 'survival')!
    expect(surv.run.survivedSec).toBeLessThanOrEqual(evaluate(fin, data, 'survival').survivedSec!)
  })
  test('solo KO e Sopravvivenza, e solo con una mappa', () => {
    expect(phasedRun(fin, [early, early], data, 'speed')).toBeNull()
    expect(phasedRun({ ...fin, map: undefined }, [early, early], data, 'damage')).toBeNull()
  })
})
