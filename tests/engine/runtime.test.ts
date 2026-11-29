import { describe, test, expect } from 'vitest'
import { RUNTIME_EFFECTS } from '../../data/runtime-effects'
import { ECONOMY_PREFIX, NEUTRAL_PREFIX, collectEffects, expectedRarity, luckRarityBonus, statReasons } from '../../src/engine/effects'
import { categoryLines, chestCost, chestCurve, chestsAffordable, economyWarnings, levelFromXp, xpToNext } from '../../src/engine/economy'
import { evaluate, pressureInputOf } from '../../src/engine/objectives'
import { RAGE_MAX, RAGE_SPAN, dynMul } from '../../src/engine/runtime'
import type { Dyn } from '../../src/engine/runtime'
import type { Build, GameData, ItemDef, RelicDef } from '../../src/engine/types'
import { fixtureData } from '../fixtures/game-data.fixture'

// Strumenti e Reliquie sintetici con le chiavi della tabella a runtime (nomi inventati).
const item = (key: string, mods: ItemDef['mods'] = [], max = 3): ItemDef => ({ key, name: `Oggetto ${key}`, desc: '', rarity: 1, mods, max })
const relic = (key: string, params: Record<string, number>, mods: RelicDef['mods'] = []): RelicDef =>
  ({ key, name: `Reliquia ${key}`, rarity: 1, mods, passiveName: 'x', passiveDesc: 'x', params })
const data: GameData = {
  ...fixtureData,
  items: [
    ...fixtureData.items,
    item('flame-orb', [{ stat: 'statusDamage', mul: 1.1 }]), item('toxic-orb'), item('rocky-helmet', [{ stat: 'thorns', add: 25 }]),
    item('protector', [{ stat: 'thorns', add: 40 }]), item('leaf-stone'), item('berry-juice'), item('electirizer'),
    item('max-revive', [], 1), item('sitrus-berry', [{ stat: 'maxHp', add: 10 }]), item('guard-spec'), item('honey', [{ stat: 'pickupRange', add: 1.5 }]),
    item('amulet-coin', [{ stat: 'gold', mul: 1.2 }]), item('star-piece', [{ stat: 'luck', add: 20 }]), item('metronome'), item('soda-pop'),
    item('revive'), item('focus-sash', [], 1), item('rainbow-wing', [], 1), item('lum-berry'),
  ],
  relics: [
    ...fixtureData.relics,
    relic('r-bell', { every: 7, r: 8, dmg: 24 }), relic('l-dragon', { hp: 0.4, r: 9, dmg: 100, secs: 3 }), relic('c-coin', { every: 120, piles: 8 }, [{ stat: 'gold', mul: 1.1 }]),
    relic('u-heart', { below: 0.35, shield: 0.2, cd: 40 }), relic('c-die', { per: 10, max: 0.12 }, [{ stat: 'luck', add: 6 }]),
  ],
}
const base: Build = { monKey: 'bulbasaur', level: 30, moves: ['tackle', 'ember'], unions: [], items: {}, relics: [], vitamins: {}, map: 'prato' }
const ev = (b: Partial<Build>, o: 'damage' | 'speed' | 'survival' = 'damage') => evaluate({ ...base, ...b }, data, o)

describe('effetti a runtime: tabella', () => {
  test('ogni voce ha un tipo, una nota e (se non valutata o neutra) un motivo preciso', () => {
    for (const [k, c] of Object.entries(RUNTIME_EFFECTS)) {
      expect(['modelled', 'estimate', 'neutral', 'economy', 'unmodeled'], k).toContain(c.kind)
      expect(c.note.length, k).toBeGreaterThan(5)
      if (c.kind === 'unmodeled' || c.kind === 'neutral') expect(c.reason, k).toBeTruthy()
      expect(c.reason ?? '', k).not.toBe('effetto condizionale non modellato')
    }
  })
})

describe('categorie delle etichette', () => {
  test('statistiche: neutre, di economia, valutate e non valutate', () => {
    expect(statReasons([{ stat: 'pickupRange', add: 1 }]).neutral).toBe(`${NEUTRAL_PREFIX}: raggio di raccolta`)
    expect(statReasons([{ stat: 'pickupRange', add: 1 }]).unmodeled).toBeNull()
    expect(statReasons([{ stat: 'gold', mul: 1.2 }]).economy).toBe(`${ECONOMY_PREFIX} (Pokédollari)`)
    expect(statReasons([{ stat: 'xpGain', mul: 1.2 }]).economy).toContain('esperienza')
    // fortuna: valutata (rarità attesa) e anche di economia (Poké Ball)
    expect(statReasons([{ stat: 'luck', add: 5 }]).unmodeled).toBeNull()
    expect(statReasons([{ stat: 'luck', add: 5 }]).economy).toContain('fortuna')
    for (const st of ['thorns', 'statusChance', 'statusDamage', 'enemyAmount', 'eliteSpawn', 'difficulty', 'flinch', 'bounces'] as const) {
      expect(statReasons([{ stat: st, add: 1 }]), st).toEqual({ unmodeled: null, neutral: null, economy: null })
    }
    expect(statReasons([{ stat: 'overheal', add: 0.1 }]).unmodeled).toBe('statistica non valutata: overheal')
  })
  test('collectEffects: neutri ed economia in liste a parte, non tra i «non valutati»', () => {
    const r = collectEffects({ ...base, items: { honey: 1, 'amulet-coin': 1, 'soda-pop': 1 }, relics: ['c-coin'] }, data)
    expect(r.neutral.map(u => u.source)).toEqual(['honey'])
    expect(r.economy.map(u => u.source).sort()).toEqual(['amulet-coin', 'c-coin', 'c-coin'])
    expect(r.unmodeled.map(u => u.source)).toEqual(['soda-pop'])
    expect(r.unmodeled[0]!.reason).toMatch(/scivolata/)
  })
  test('righe della UI: nome e dettagli, senza ripetere la categoria (è nel titolo)', () => {
    const lines = categoryLines([
      { source: 'a', reason: `${ECONOMY_PREFIX} (esperienza, Pokédollari)` },
      { source: 'b', reason: `${NEUTRAL_PREFIX}: raggio di raccolta` },
      { source: 'c', reason: `${ECONOMY_PREFIX}: Poké Ball più economiche` },
      { source: 'c', reason: `${ECONOMY_PREFIX} (Pokédollari)` },
    ], k => k.toUpperCase())
    expect(lines).toEqual(['A (esperienza, Pokédollari)', 'B (raggio di raccolta)', 'C (Poké Ball più economiche; Pokédollari)'])
    expect(lines.join(' ')).not.toContain('economia')
  })
  test('il punteggio espone neutri ed economia separati', () => {
    const e = ev({ items: { honey: 1, 'amulet-coin': 1 } })
    expect(e.neutral.length).toBe(1)
    expect(e.economy.length).toBe(1)
    expect(e.unmodeled.some(u => u.source === 'honey' || u.source === 'amulet-coin')).toBe(false)
  })
})

describe('famiglie valutate', () => {
  test('spine: più bajas (KO), anche col Casco (spine non fisse)', () => {
    // una sola mossa: i nemici arrivano addosso (con due mosse li uccide tutti prima)
    const one = { moves: ['tackle'] }
    const none = ev(one), prot = ev({ ...one, items: { protector: 1 } }), helm = ev({ ...one, items: { protector: 1, 'rocky-helmet': 1 } })
    expect(prot.kos!).toBeGreaterThan(none.kos!)
    expect(helm.kos!).toBeGreaterThanOrEqual(prot.kos!)
    expect(ev({ ...one, items: { 'rocky-helmet': 1 } }).kos!).toBeGreaterThan(none.kos!)
  })
  test('danno nel tempo: la probabilità di stati e il danno degli stati contano', () => {
    const a = ev({ items: { 'flame-orb': 1 } }), b = ev({})
    expect(a.axes.clear).toBeGreaterThan(b.axes.clear)
    expect(a.estimatedSources).toContain('flame-orb')
    expect(ev({ items: { 'toxic-orb': 2 } }).axes.dps).toBeGreaterThan(b.axes.dps)
  })
  test('fortuna: rarità attesa maggiore, vitamine più forti, Dado con critico', () => {
    expect(expectedRarity(0, 40, 3)).toBeGreaterThan(1)
    expect(expectedRarity(50, 40, 3)).toBeGreaterThan(expectedRarity(0, 40, 3))
    expect(luckRarityBonus(0)).toBe(0)
    expect(luckRarityBonus(20)).toBeGreaterThan(0)
    const v = { protein: 4 }
    expect(ev({ vitamins: v, items: { 'star-piece': 1 } }).axes.dps).toBeGreaterThan(ev({ vitamins: v }).axes.dps)
    expect(ev({ relics: ['c-die'] }).axes.dps).toBeGreaterThan(ev({}).axes.dps)
  })
  test('per baja: Piedra Hoja più danno alle ondate e cura; Zumo di bacche cura', () => {
    expect(ev({ items: { 'leaf-stone': 2 } }).kos!).toBeGreaterThan(ev({}).kos!)
    expect(ev({ items: { 'berry-juice': 3 } }, 'survival').survivedSec!).toBeGreaterThanOrEqual(ev({}, 'survival').survivedSec!)
  })
  test('periodici: onda della Reliquia e fulmini aggiungono danno sui boss e alle ondate', () => {
    const cases: Partial<Build>[] = [{ relics: ['r-bell'] }, { items: { electirizer: 1 } }]
    for (const x of cases) {
      const e = ev(x)
      expect(e.axes.dps).toBeGreaterThan(ev({}).axes.dps)
      expect(e.axes.clear).toBeGreaterThan(ev({}).axes.clear)
    }
  })
  test('PS bassi e salvataggi: si sopravvive di più (mai di meno)', () => {
    const plain = ev({}, 'survival').survivedSec!
    const cases: Partial<Build>[] = [{ relics: ['u-heart'] }, { relics: ['l-dragon'] }, { items: { 'max-revive': 1 } }, { items: { 'sitrus-berry': 1 } }, { items: { 'guard-spec': 2 } }]
    for (const x of cases) {
      expect(ev(x, 'survival').survivedSec!, JSON.stringify(x)).toBeGreaterThanOrEqual(plain)
    }
    expect(ev({ items: { 'max-revive': 1 } }, 'survival').survivedSec!).toBeGreaterThan(plain)
  })
  test('moltiplicatori dinamici: Metrónomo pieno senza colpi, quasi nullo colpito di continuo', () => {
    const d: Dyn = { metronome: 1, claw: null, cell: 0, reaper: 0, amber: null, adrenaline: 0, abyss: null, fast: 0, lure: 0, rage: false }
    expect(dynMul(d, { lambda: 0, killRate: 0, kills: 0, hpFrac: 1, eliteKills: 0 })).toBeCloseTo(1.4)
    expect(dynMul(d, { lambda: 2, killRate: 0, kills: 0, hpFrac: 1, eliteKills: 0 })).toBeCloseTo(1.01, 2)
    expect(dynMul({ ...d, metronome: 0, reaper: 2 }, { lambda: 0, killRate: 0, kills: 5000, hpFrac: 1, eliteKills: 0 })).toBeCloseTo(1.6)
    expect(dynMul({ ...d, metronome: 0, amber: { above: 0.8, dmg: 0.07 } }, { lambda: 0, killRate: 0, kills: 0, hpFrac: 0.5, eliteKills: 0 })).toBe(1)
  })
})

describe('Round 10: Caramelo Furia, salvataggi, Baya Ziuela', () => {
  const st = (hpFrac: number) => ({ lambda: 0, killRate: 0, kills: 0, hpFrac, eliteKills: 0 })
  const none: Dyn = { metronome: 0, claw: null, cell: 0, reaper: 0, amber: null, adrenaline: 0, abyss: null, fast: 0, lure: 0, rage: false }
  test('Caramelo Furia: un solo moltiplicatore dai PS simulati, ×1 a PS pieni, ×1,6 dal 40% in giù', () => {
    const d: Dyn = { ...none, rage: true }
    expect([RAGE_MAX, RAGE_SPAN]).toEqual([0.6, 0.6])
    expect(dynMul(d, st(1))).toBeCloseTo(1, 12)
    expect(dynMul(d, st(0.7))).toBeCloseTo(1 + 0.6 * 0.3 / 0.6, 12)
    expect(dynMul(d, st(0.4))).toBeCloseTo(1.6, 12)
    expect(dynMul(d, st(0.1))).toBeCloseTo(1.6, 12)
    expect(dynMul(none, st(0.1))).toBe(1)
    // copie: stesso moltiplicatore (il gioco controlla solo se c'è)
    const rt = (n: number) => pressureInputOf({ ...base, items: { 'rage-candy-bar': n } }, data, 'damage')!.input.rt!.dyn
    expect(rt(1).rage).toBe(true)
    expect(rt(2)).toEqual(rt(1))
  })
  test('salvataggi: ordine del gioco, un Revivir per copia (una volta sola), invulnerabilità 2,5 s e 3 s', () => {
    const rs = pressureInputOf({ ...base, relics: ['l-dragon'], items: { 'max-revive': 1, revive: 2, 'rainbow-wing': 1, 'focus-sash': 1 } }, data, 'survival')!.input.rt!.rescues
    expect(rs.map(r => r.key)).toEqual(['l-dragon', 'focus-sash', 'rainbow-wing', 'revive', 'revive', 'max-revive'])
    const rev = rs.filter(r => r.key === 'revive')
    for (const r of rev) expect([r.iframes, r.cd, r.perZone]).toEqual([2.5, Infinity, false])
    expect(rs.find(r => r.key === 'max-revive')!.iframes).toBe(3)
  })
  test('Baya Ziuela: cura 12% + 4% per copia in più (stima: ogni 30 s)', () => {
    const heal = (n: number) => pressureInputOf({ ...base, items: n ? { 'lum-berry': n } : {} }, data, 'survival')!.input
    const h0 = heal(0).heal, maxHp = heal(1).stats.maxHp
    const per = (heal(1).heal - h0) / (maxHp / 30)
    expect((heal(3).heal - h0) / (maxHp / 30) / per).toBeCloseTo((0.12 + 0.04 * 2) / 0.12, 9)
  })
})

describe('economia', () => {
  test('prezzo delle Poké Ball: curva del gioco, fortuna e Pepite', () => {
    expect(chestCurve(0)).toBe(1)
    expect(chestCost(0, 0, 0)).toBe(18)
    expect(chestCost(5, 0, 0)).toBeGreaterThan(chestCost(4, 0, 0))
    expect(chestCost(5, 100, 0)).toBe(Math.round(18 * chestCurve(5) * 0.75))
    expect(chestCost(5, 0, 10)).toBe(Math.round(18 * chestCurve(5) * 0.6))
    expect(chestsAffordable(17, 0, 0, 1, 42)).toBe(0)
    expect(chestsAffordable(18, 0, 0, 1, 42)).toBe(1)
    expect(chestsAffordable(1e12, 0, 0, 1, 42)).toBe(42)
  })
  test('livelli: curva del gioco', () => {
    expect(xpToNext(1)).toBe(Math.round(8 + 5.5 + 1))
    expect(levelFromXp(0)).toBe(1)
    expect(levelFromXp(xpToNext(1))).toBe(2)
  })
  test('stima per build: più oro → almeno tante Poké Ball; avvisi se non bastano', () => {
    const a = ev({ items: { 'amulet-coin': 1 } }).econ!, b = ev({}).econ!
    expect(a.gold).toBeGreaterThan(b.gold)
    expect(a.bought).toBeGreaterThanOrEqual(b.bought)
    expect(economyWarnings({ gold: 0, bought: 0, free: 2, itemsNeeded: 6, level: 50, completed: true, zones: [] })[0]).toMatch(/Poké Ball/)
    expect(economyWarnings({ gold: 0, bought: 10, free: 12, itemsNeeded: 6, level: 20, completed: true, zones: [] })[0]).toMatch(/Livello/)
    expect(economyWarnings({ gold: 0, bought: 10, free: 12, itemsNeeded: 6, level: 50, completed: true, zones: [] })).toEqual([])
    // il livello di confronto è quello della build (dalla partita stimata per i KO)
    expect(economyWarnings({ gold: 0, bought: 10, free: 12, itemsNeeded: 6, level: 50, completed: true, zones: [] }, 60)[0]).toMatch(/sotto il 60/)
  })
})
