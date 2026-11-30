import { describe, test, expect } from 'vitest'
import { ALTAR_TIERS, BLESSINGS, BLESSING_RARITY_MULT, PORYGON } from '../../data/blessings'
import {
  CLASSIC_BLESSING_ELEMENTS, emptyAdvice,
  altarTiers, blessingSchedule, chooseBlessings, phaseBlessingKeys, eligibleBlessings, offerValue, pickWeights, porygonWeights, rarityDist, snorlaxChance, withBlessings,
} from '../../src/engine/blessings'
import { reachShare, sweepSeconds } from '../../src/engine/economy'
import { applyModGroups, blessingAmount, blessingModsOf, collectEffects, porygonModsOf } from '../../src/engine/effects'
import { buildStats } from '../../src/engine/objectives'
import { optimize } from '../../src/engine/optimizer'
import { altarChargeSec, blessingCost, speedBlessings, speedPlan, speedRunAt } from '../../src/engine/speedplan'
import type { Build, StatBlock } from '../../src/engine/types'
import { buildSchema } from '../../src/build-schema'
import { farmFixture, fixtureData } from '../fixtures/game-data.fixture'

const map = fixtureData.maps![0]!.key
const base: Build = {
  monKey: 'bulbasaur', level: 40, map, labMax: true, moves: ['razor-leaf', 'solar-beam', 'vine-whip'], unions: [],
  items: { 'muscle-band': 2 }, relics: [], vitamins: {},
}
const tier = (k: string) => ALTAR_TIERS.find(t => t.key === k)!

describe('Benedizioni: tabella del gioco', () => {
  test('pool, valori per unità di rarità e moltiplicatori di rarità', () => {
    expect(BLESSINGS).toHaveLength(22)
    expect(BLESSING_RARITY_MULT).toEqual([1, 1.2, 1.45, 1.75, 2.1])
    const by = Object.fromEntries(BLESSINGS.map(b => [b.key, b]))
    expect(by.damage).toMatchObject({ stat: 'damage', kind: 'mul', per: 0.12 })
    expect(by.maxHp).toMatchObject({ kind: 'add', per: 20 })
    expect(by.critChance).toMatchObject({ kind: 'add', per: 0.06 })
    expect(by.physical).toMatchObject({ kind: 'mul', per: 0.18, needs: 'physical' })
    expect(by.lifesteal).toMatchObject({ kind: 'add', per: 0.02 })
    expect(by.projectiles).toMatchObject({ min: 2, needs: 'count' })
    // un mod per chiave: mul = 1 + per × e, add = per × e
    const mods = blessingModsOf([{ keys: { damage: 1.45, maxHp: 2.1, armor: 1 } }])
    expect(mods.find(m => m.key === 'damage')!.mods[0]).toEqual({ stat: 'damage', mul: 1 + 0.12 * 1.45 })
    expect(mods.find(m => m.key === 'maxHp')!.mods[0]).toEqual({ stat: 'maxHp', add: 42 })
    expect(mods.find(m => m.key === 'armor')!.mods[0]).toEqual({ stat: 'armor', add: 8 })
    // Proiettili: 1, 2 da moltiplicatore 2 (leggendaria)
    expect(blessingAmount('projectiles', 1.75)).toBe(1)
    expect(blessingAmount('projectiles', 2.1)).toBe(2)
    expect(blessingAmount('damage', 1.2)).toBe(1.2)
    // Porygon: 12 voci, la Fortuna non ha perdita
    expect(PORYGON).toHaveLength(12)
    expect(PORYGON.find(p => p.stat === 'luck')!.loss).toBeUndefined()
    expect(PORYGON.find(p => p.stat === 'regen')).toMatchObject({ gain: { kind: 'add', v: 2.5 }, loss: { kind: 'mul', v: 0.6 } })
  })
  test('gruppo a parte: due benedizioni sulla stessa statistica si sommano (×1,24), poi × strumenti', () => {
    const one = buildStats(withBlessings(base, [{ keys: { damage: 1 } }]), fixtureData, 'damage')!
    const two = buildStats(withBlessings(base, [{ keys: { damage: 1 } }, { keys: { damage: 1 } }]), fixtureData, 'damage')!
    const none = buildStats(base, fixtureData, 'damage')!
    expect(one.damage / none.damage).toBeCloseTo(1.12, 9)
    expect(two.damage / none.damage).toBeCloseTo(1.24, 9)
    // gruppo di Porygon: guadagno e perdita attesi
    const p = porygonModsOf([{ keys: {}, porygon: { gain: { damage: 0.5 }, loss: { xpGain: 1 } } }])
    expect(p.find(x => x.key === 'damage')!.mods[0]).toEqual({ stat: 'damage', mul: 1.15 })
    expect(p.find(x => x.key === 'xpGain')!.mods[0]).toEqual({ stat: 'xpGain', mul: 0.8 })
    const s = applyModGroups({ damage: 1, xpGain: 1, typeBoost: {} } as unknown as StatBlock, [p.flatMap(x => x.mods)])
    expect(s.damage).toBeCloseTo(1.15, 9)
    // categorie: Esperienza è economia, Raggio di raccolta neutra (mai «non valutati»)
    const fx = collectEffects(withBlessings(base, [{ keys: { xpGain: 1, pickupRange: 1 } }]), fixtureData)
    expect(fx.economy.some(u => u.source === 'blessing:xpGain')).toBe(true)
    expect(fx.neutral.some(u => u.source === 'blessing:pickupRange')).toBe(true)
    expect(fx.unmodeled.some(u => u.source.startsWith('blessing:'))).toBe(false)
  })
  test('le build salvate con o senza benedizioni passano lo schema', () => {
    expect(buildSchema.safeParse(base).success).toBe(true)
    expect(buildSchema.safeParse(withBlessings(base, [{ keys: { damage: 1 }, porygon: { gain: { area: 1 }, loss: { xpGain: 1 } } }])).success).toBe(true)
  })
})

describe('Benedizioni: fonti (dal gioco)', () => {
  test('livelli degli altari: A = 3, 5, 7 e con Zahorí', () => {
    // A = 3: nessun epico, 1 raro (round 0,9), 2 comuni; il dorato (0,2 senza fortuna) prende il primo, il raro
    expect(altarTiers(3, 0)).toEqual({ comune: 2, raro: 0.8, epico: 0, dorato: 0.2 })
    // A = 5: 1 epico, 2 rari, 2 comuni
    const a5 = altarTiers(5, 0)
    expect(a5.comune).toBe(2); expect(a5.raro).toBe(2); expect(a5.epico).toBeCloseTo(0.8, 9); expect(a5.dorato).toBeCloseTo(0.2, 9)
    // A = 7: max(1, round(1,05)) = 1 epico, round(2,1) = 2 rari, 4 comuni
    const a7 = altarTiers(7, 0)
    expect(a7.comune).toBe(4); expect(a7.raro).toBe(2); expect(a7.epico).toBeCloseTo(0.8, 9)
    // dorato: min(0,3; 0,2 × √(1 + fortuna/100))
    expect(altarTiers(5, 125).dorato).toBeCloseTo(0.3, 9)
    expect(altarTiers(5, 300).dorato).toBeCloseTo(0.3, 9)
    expect(altarTiers(5, 21).dorato).toBeCloseTo(0.22, 9)
    // Zahorí: +1 altare dalla zona 2 (mapa del lato predefinito: 5 altari)
    const z = blessingSchedule({ ...base, items: { 'dowsing-machine': 1 } }, fixtureData, false, [0, 0, 0], { levels: [20, 30, 40] })
    const altars = (zone: number) => z[zone]!.filter(o => o.source === 'altare').reduce((a, o) => a + o.count, 0)
    expect(altars(0)).toBeCloseTo(5, 9)
    expect(altars(1)).toBeCloseTo(6, 9)
    expect(altars(2)).toBeCloseTo(6, 9)
  })
  test('Snorlax: benedizione con probabilità min(0,85; 0,5 × (1 + fortuna/100)), due per zona', () => {
    expect(snorlaxChance(0)).toBe(0.5)
    expect(snorlaxChance(50)).toBeCloseTo(0.75, 9)
    expect(snorlaxChance(100)).toBe(0.85)
    const z = blessingSchedule(base, fixtureData, false, [0, 0, 0], { levels: [20, 30, 40] })
    expect(z[0]!.find(o => o.source === 'snorlax')!.count).toBeCloseTo(1, 9)
    expect(z[0]!.find(o => o.source === 'dojo')).toMatchObject({ count: 1, free: 4 })
    expect(z[0]!.find(o => o.source === 'porygon')).toMatchObject({ count: 1 })
  })
  test('carica: base × (1 + 0,25 × (min(3, zona) − 1)) / (1 + 0,3 × Llave Secreta)', () => {
    expect(altarChargeSec(tier('comune'), 1, 0)).toBe(8)
    expect(altarChargeSec(tier('comune'), 2, 0)).toBe(10)
    expect(altarChargeSec(tier('comune'), 3, 0)).toBe(12)
    expect(altarChargeSec(tier('comune'), 4, 0)).toBe(12)
    expect(altarChargeSec(tier('dorato'), 3, 1)).toBeCloseTo(35 * 1.5 / 1.3, 9)
    // dorato sigillato per 90 s: la zona dura almeno sigillo + carica
    const c = blessingCost([{ source: 'altare', tier: 'dorato', zone: 0, count: 1, min: 3, offers: 4, picks: 2, mult: 1 }], 0, 280, 1, 0)
    expect(c.minWake).toBe(125)
    expect(c.extraSec).toBeGreaterThan(35)
  })
  test('senza fine: le fonti ricompaiono, le benedizioni crescono col tempo; Porygon una volta', () => {
    const at = (T: number) => blessingSchedule(base, fixtureData, true, [0, 0, 0], { levels: [40, 40, 40], endlessSec: T, endlessPhaseSecs: 600 })
    const total = (s: ReturnType<typeof at>, src: string) => s.flat().filter(o => o.source === src).reduce((a, o) => a + o.count, 0)
    expect(total(at(0), 'altare')).toBeCloseTo(3, 9)
    expect(total(at(1000), 'altare')).toBeCloseTo(3 * (1 + 1000 / 200), 9)
    expect(total(at(1500), 'dojo')).toBeCloseTo(1 + 1500 / 300, 9)
    expect(total(at(1500), 'porygon')).toBe(1)
  })
})

describe('Benedizioni: scelta attesa', () => {
  test('rarità dell\'offerta col tiro degli strumenti e la rarità minima', () => {
    const d = rarityDist(0, 1, 1, 0)
    expect(d.reduce((a, x) => a + x, 0)).toBeCloseTo(1, 12)
    expect(d[2]).toBe(0) // c = 1: l(3, 10) = 0
    expect(d[0]).toBeCloseTo(70 / 94, 9)
    const min2 = rarityDist(0, 1, 1, 2)
    expect(min2[2]).toBeCloseTo(1, 9)
    expect(offerValue(min2).e).toBeCloseTo(1.45, 9)
    expect(offerValue(rarityDist(0, 40, 3, 4)).projN).toBe(2)
  })
  test('migliore di k chiavi senza rimpiazzo: P(posto i) = C(N − i, k − 1) / C(N, k)', () => {
    const w = pickWeights(5, 3)
    expect(w[0]).toBeCloseTo(0.6, 12)
    expect(w[1]).toBeCloseTo(0.3, 12)
    expect(w[2]).toBeCloseTo(0.1, 12)
    expect(w[3]).toBe(0)
    expect(w.reduce((a, x) => a + x, 0)).toBeCloseTo(1, 12)
    // altare dorato: le prime 2 di 4 offerte
    const g = pickWeights(6, 4, 2)
    expect(g.reduce((a, x) => a + x, 0)).toBeCloseTo(2, 12)
    expect(g[0]).toBeCloseTo(4 / 6, 12)
    // meno chiavi che offerte: si prendono tutte
    expect(pickWeights(2, 3)).toEqual([1, 0])
  })
  test('Porygon: la migliore delle 3 coppie, o nessuna se tutte peggiorano', () => {
    const gain = Object.fromEntries(PORYGON.map(p => [p.stat, 0.01]))
    const lossBad = Object.fromEntries(PORYGON.filter(p => p.loss).map(p => [p.stat, -1]))
    const none = porygonWeights(gain, lossBad)
    expect(Object.keys(none.gain)).toHaveLength(0)
    const lossSome = Object.fromEntries(PORYGON.filter(p => p.loss).map(p => [p.stat, -0.5]))
    const ok = porygonWeights({ ...gain, damage: 1 }, { ...lossSome, xpGain: 0, duration: 0 })
    const sum = Object.values(ok.gain).reduce((a, x) => a + x, 0)
    expect(sum).toBeGreaterThan(0)
    expect(sum).toBeLessThanOrEqual(1 + 1e-9)
    // il guadagno più preso è il Danno, la perdita accettata Esperienza o Durata
    const top = (r: Record<string, number>) => Object.entries(r).sort((a, b) => b[1] - a[1])[0]![0]
    expect(top(ok.gain)).toBe('damage')
    expect(['xpGain', 'duration']).toContain(top(ok.loss))
  })
  test('requisiti delle mosse: senza mosse speciali né proiettili niente Danno speciale e Proiettili', () => {
    const keys = eligibleBlessings({ ...base, moves: ['razor-leaf'] }, fixtureData).map(b => b.key)
    expect(keys).toContain('physical')
    expect(keys).not.toContain('special')
    expect(keys).not.toContain('projSpeed')
    const both = eligibleBlessings(base, fixtureData).map(b => b.key)
    expect(both).toContain('special')
  })
  test('KO: il Danno batte la Rigenerazione; Sopravvivenza: il contrario (build che regge col recupero)', () => {
    const b: Build = { monKey: 'bulbasaur', level: 40, map, labMax: true, moves: ['leech-seed'], unions: [], items: { 'oran-berry': 5 }, relics: [], vitamins: {} }
    const ko = chooseBlessings(b, fixtureData, 'damage', { levels: [20, 30, 40] }).rankings[0]!
    const sv = chooseBlessings(b, fixtureData, 'survival', { levels: [20, 30, 40], endlessSec: 900, endlessPhaseSecs: 600 }).rankings[0]!
    expect(ko.gains.damage!).toBeGreaterThan(ko.gains.regen!)
    expect(sv.gains.regen!).toBeGreaterThan(sv.gains.damage!)
    expect(ko.order.indexOf('damage')).toBeLessThan(ko.order.indexOf('regen'))
    expect(sv.order.indexOf('regen')).toBeLessThan(sv.order.indexOf('damage'))
  })
  test('scelta completa: tratti, Dojo con la chiave migliore e consiglio con i nomi e il numero', () => {
    const ch = chooseBlessings(base, fixtureData, 'damage', { levels: [20, 30, 40] })
    expect(ch.zones).toHaveLength(3)
    const best = ch.rankings[0]!.order[0]!
    // il Dojo dà la migliore a rarità leggendaria (2,1)
    expect(ch.zones[0]!.keys[best]!).toBeGreaterThanOrEqual(2.1)
    // 5 altari (dorato: 2 scelte) + 1 Snorlax atteso + 1 Dojo + 2 Dominanti per zona (Normale)
    expect(ch.advice.count).toBe(Math.round(3 * (5 + 0.2 + 1 + 1 + 2)))
    expect(ch.advice.sources.find(x => x.source === 'dominante')?.count).toBe(6)
    expect(ch.advice.order.length).toBeGreaterThan(0)
    expect(ch.advice.phases).toHaveLength(3)
    // riusare gli ordini dà lo stesso risultato senza valutazioni
    const again = chooseBlessings(base, fixtureData, 'damage', { levels: [20, 30, 40] }, { rankings: ch.rankings })
    expect(again.zones).toEqual(ch.zones)
  })
  test('per elemento: altari, Snorlax, Dojo, Porygon e Dominanti della modalità; da evitare quelli che il piano non tiene', () => {
    const ch = chooseBlessings(base, fixtureData, 'damage', { levels: [20, 30, 40] })
    const el = ch.advice.elements!
    expect(el.map(e => e.source)).toEqual(['altare', 'snorlax', 'dojo', 'porygon', 'dominante'])
    expect(el.find(e => e.source === 'altare')).toMatchObject({ take: true, keys: ch.advice.order })
    expect(el.find(e => e.source === 'dojo')!.keys).toEqual(ch.advice.order.slice(0, 1))
    // Speedrun: solo i Dojo tenuti; gli altri ci sono ma da evitare
    const sp = chooseBlessings(base, fixtureData, 'speed', { levels: [20, 30, 40] }, { filter: o => o.source === 'dojo' })
    expect(sp.advice.elements!.filter(e => e.take).map(e => e.source)).toEqual(['dojo'])
    expect(sp.advice.elements!.find(e => e.source === 'altare')).toEqual({ source: 'altare', take: false, keys: [] })
    // nessuna fonte che valga il tempo: tutti da evitare
    expect(emptyAdvice(CLASSIC_BLESSING_ELEMENTS).elements!.every(e => !e.take)).toBe(true)
  })
})

describe('Benedizioni: Speedrun', () => {
  const data = farmFixture()
  test('il tempo delle fonti sposta il risveglio del guardiano e allunga la corsa', () => {
    const p = speedPlan(data, base, 4, 6)!
    expect(p).not.toBeNull()
    const farm = p.legs.map(l => l.wakeSec)
    const cost = [{ extraSec: 30, minWake: 0 }, { extraSec: 0, minWake: 0 }, { extraSec: 0, minWake: 0 }]
    const slow = speedRunAt(data, base, farm, 4, 6, false, cost)!
    expect(slow.legs[0]!.wakeSec).toBeCloseTo(farm[0]! + 30, 6)
    expect(slow.totalSec).toBeGreaterThan(p.totalSec)
  })
  test('salta gli altari epici e dorati quando il loro tempo vale più del guadagno', () => {
    const p = speedPlan(data, base, 4, 6)!
    const sb = speedBlessings(data, base, 4, 6, false, p)
    // con le lotte al tetto di durata il guadagno è piccolo: nessuna fonte, o almeno né epici né dorati
    if (sb) {
      expect(sb.groups.flat()).not.toContain('dorato')
      expect(sb.plan.totalSec).toBeLessThan(p.totalSec)
    } else expect(sb).toBeNull()
    const r = optimize(data, { monKey: 'bulbasaur', objective: 'speed', level: 40, fourthSlot: true, labMax: true, map, levelFromRun: true, profile: 'fast' })
    expect(r.blessings).not.toBeNull()
    expect(r.blessings!.count).toBeGreaterThanOrEqual(0)
  }, 60000)
})

describe('Benedizioni nel risultato', () => {
  test('KO: la build porta le benedizioni, le fasi i tratti fino al loro', () => {
    const r = optimize(fixtureData, { monKey: 'bulbasaur', objective: 'damage', level: 40, fourthSlot: true, labMax: true, map, levelFromRun: true, profile: 'fast' })
    expect(r.blessings).not.toBeNull()
    expect(r.build.blessings?.length).toBe(3)
    expect(r.blessings!.count).toBeGreaterThan(0)
    expect(r.score.unmodeled.some(u => u.source === 'benedizioni')).toBe(true)
    for (const ph of r.phases) expect(ph.blessings).toBeDefined()
  }, 60000)
})

describe('Porygon: perdite consigliate tra le pari', () => {
  test('a punteggio saturo si consigliano le statistiche che la build non usa', async () => {
    const { porygonLosses, PORYGON_LOSS_TIE } = await import('../../src/engine/blessings')
    // danno e PS quasi pari a Esperienza e Durata (rumore del punteggio): prima Esperienza e Durata
    expect(porygonLosses({ damage: -0.0001, maxHp: -0.0002, xpGain: -0.0005, duration: -0.0008, area: -0.3 })).toEqual(['xpGain', 'duration'])
    // fuori dalla tolleranza vince la perdita meno dannosa
    expect(porygonLosses({ damage: 0, xpGain: -(PORYGON_LOSS_TIE + 0.01), moveSpeed: -0.5 })).toEqual(['damage', 'xpGain'])
    expect(porygonLosses({})).toEqual([])
  })
})

describe('benedizioni di evento: Dominante e cometa', () => {
  test('Dominanti per zona: 2, 3 da Incubo; prima con la difficoltà', async () => {
    const { totemTimes, eventsBetween } = await import('../../src/engine/blessings')
    expect(totemTimes(0, 0)).toEqual([290, 420])
    expect(totemTimes(1, 0)).toEqual([255, 420])
    expect(totemTimes(1, 2)).toEqual([225, 390, 480])
    // senza fine: la prima cometa a 150 s, poi una ogni 120 s in media
    expect(eventsBetween(150, 120, 0, 149)).toBe(0)
    expect(eventsBetween(150, 120, 0, 390)).toBeCloseTo(3, 9)
    expect(eventsBetween(150, 120, 390, 630)).toBeCloseTo(2, 9)
  })
})

describe('velocità: giro della mappa per raggiungere le fermate', () => {
  const big = { ...fixtureData, maps: [...(fixtureData.maps ?? []), { ...fixtureData.maps![0]!, key: 'enorme', size: 840 }] }
  const total = (z: { source: string; count: number }[], src: string) => z.filter(o => o.source === src).reduce((a, o) => a + o.count, 0)
  test('reachShare: 1 se il giro ci sta, altrimenti in proporzione e cresce con la velocità', () => {
    expect(reachShare(280, 30, 1, 600)).toBe(1)
    const slow = reachShare(840, 120, 1, 600), fast = reachShare(840, 120, 1.3, 600)
    expect(slow).toBeGreaterThan(0)
    expect(slow).toBeLessThan(1)
    expect(fast).toBeGreaterThan(slow)
    expect(sweepSeconds(840, 120, 2)).toBeCloseTo(sweepSeconds(840, 120, 1) / 2, 6)
  })
  test('partita classica: su una mappa piccola la velocità non cambia le offerte, su una enorme sì', () => {
    const small = (v: number) => blessingSchedule(base, fixtureData, false, [0, 0, 0], { levels: [20, 30, 40] }, v)[0]!
    expect(total(small(1.3), 'altare')).toBeCloseTo(total(small(1), 'altare'), 9)
    const huge = (v: number) => blessingSchedule({ ...base, map: 'enorme' }, big, false, [0, 0, 0], { levels: [20, 30, 40] }, v)[0]!
    expect(total(huge(1.3), 'altare')).toBeGreaterThan(total(huge(1), 'altare'))
    expect(total(huge(1.3), 'dojo')).toBeGreaterThan(total(huge(1), 'dojo'))
  })
  test('senza fine: su una mappa enorme il giro supera la ricomparsa e la velocità porta più visite', () => {
    const at = (v: number) => blessingSchedule({ ...base, map: 'enorme' }, big, true, [0, 0, 0], { levels: [40, 40, 40], endlessSec: 1800, endlessPhaseSecs: 600 }, v)[1]!
    expect(total(at(1.5), 'altare')).toBeGreaterThan(total(at(1), 'altare'))
    const small = (v: number) => blessingSchedule(base, fixtureData, true, [0, 0, 0], { levels: [40, 40, 40], endlessSec: 1800, endlessPhaseSecs: 600 }, v)[1]!
    expect(total(small(1.5), 'snorlax')).toBeCloseTo(total(small(1), 'snorlax'), 9)
  })
})

describe('benedizioni per fase', () => {
  test('una fase senza mosse speciali non propone il danno speciale', () => {
    const ph = { monKey: 'bulbasaur', level: 10, moves: [{ key: 'razor-leaf' }], unions: [] as [string, string][] }
    expect(phaseBlessingKeys(fixtureData, ph, ['special', 'physical'])).toEqual(['physical'])
    expect(phaseBlessingKeys(fixtureData, { ...ph, moves: [{ key: 'razor-leaf' }, { key: 'solar-beam' }] }, ['special', 'physical'])).toEqual(['special', 'physical'])
  })
})
