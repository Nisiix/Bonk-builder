import { describe, test, expect } from 'vitest'
import {
  ARMOR_IS_ESTIMATED, ARMOR_MAX_REDUCTION, ARMOR_MIN_REDUCTION, FUSION_IS_ESTIMATED,
  TYPE_CHART_CONVERSION, TYPE_CHART_MAX, TYPE_CHART_MIN, FUSION_BASE_DMG, FUSION_MIN_COOLDOWN, MEGA_CRIT_K,
  ARCH_USES_PROJECTILES, ARCH_DPS_ESTIMATED, ARCH_UNMODELED, INCOMING_MAX, INCOMING_MIN, INCOMING_TYPE_IS_ESTIMATED,
  MIN_COOLDOWN, STAB_ADAPTABILITY_MULT, STAB_MULT,
  armorReduction, critFactor, effectiveHp, fusionAreaCdFactor, fusionDps, fusionTypeCls, hitsPerUse, incomingTypeFactor,
  levelFactor, moveDps, moveLevelDmg, resolveFusion, typeEffectiveness,
} from '../../src/engine/combat'
import { FUSION_LEVEL, MOVE_LEVEL, computeBaseStats } from '../../src/engine/stats'
import type { GameData, Mon, MoveDef, StatBlock } from '../../src/engine/types'
import { fixtureData as data } from '../fixtures/game-data.fixture'
import { loadGolden } from '../golden/load'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const mv = (k: string): MoveDef => {
  const m = data.moves.find(x => x.key === k)
  if (!m) throw new Error(`mossa di test mancante: ${k}`)
  return m
}
const flat: Mon = { key: 't', name: 'T', types: ['normal'], base: { hp: 50, atk: 50, def: 50, spa: 50, spd: 50, spe: 50 }, learnable: [] }
const stats: StatBlock = computeBaseStats(flat, 0)
const ctx = { typeChart: data.typeChart }

describe('resolveFusion', () => {
  test('firma', () => expect(resolveFusion(mv('razor-leaf'), mv('solar-beam'), data.fusions).key).toBe('fu-1'))
  test('firma in ordine inverso', () => expect(resolveFusion(mv('solar-beam'), mv('razor-leaf'), data.fusions).key).toBe('fu-1'))
  test('reazione tra tipi (in entrambi gli ordini)', () => {
    expect(resolveFusion(mv('ember'), mv('bubble'), data.fusions).key).toBe('re-steam')
    expect(resolveFusion(mv('bubble'), mv('ember'), data.fusions).key).toBe('re-steam')
  })
  test('la firma ha la precedenza sulla reazione', () => {
    // water-gun + bite è firma fu-2
    expect(resolveFusion(mv('water-gun'), mv('bite'), data.fusions).key).toBe('fu-2')
  })
  test('tipo uguale', () => expect(resolveFusion(mv('razor-leaf'), mv('vine-whip'), data.fusions).key).toBe('ty-grass'))
  test('tipo condiviso tramite type2', () => {
    // rain-dance (water/electric) + water-gun condividono water, ma water+water non ha fusione di tipo → glitch
    expect(resolveFusion(mv('rain-dance'), mv('water-gun'), data.fusions).key).toBe('glitch')
  })
  test('come il gioco: contano solo i tipi primari (type2 non attiva reazioni né fusioni di tipo)', () => {
    // il secondo tipo Fuoco non basta per la reazione Acqua + Fuoco, né il secondo tipo Planta per la fusione di tipo
    const wf: MoveDef = { ...mv('tackle'), key: 'x-wf', type: 'normal', type2: 'fire' }
    expect(resolveFusion(mv('bubble'), wf, data.fusions).key).toBe('glitch')
    const ng: MoveDef = { ...mv('tackle'), key: 'x-ng', type: 'normal', type2: 'grass' }
    expect(resolveFusion(mv('razor-leaf'), ng, data.fusions).key).toBe('glitch')
  })
  test('glitch', () => expect(resolveFusion(mv('tackle'), mv('bite'), data.fusions).key).toBe('glitch'))
  test('deterministico: prima in ordine dati', () => {
    const f = [...data.fusions]
    const dup = { ...data.fusions.find(x => x.key === 'ty-grass')!, key: 'ty-grass-2' }
    expect(resolveFusion(mv('razor-leaf'), mv('vine-whip'), [...f, dup]).key).toBe('ty-grass')
  })
  test('senza glitch lancia un errore chiaro', () => {
    expect(() => resolveFusion(mv('tackle'), mv('bite'), data.fusions.filter(x => x.kind !== 'glitch'))).toThrow(/glitch/i)
  })
})

describe('golden fusioni', () => {
  const golden = loadGolden<{ a: string; b: string; fusionKey: string }[]>('fusion')
  const gdPath = join(__dirname, '../../data/game-data.json')
  const real: GameData | null = existsSync(gdPath) ? JSON.parse(readFileSync(gdPath, 'utf8')) : null
  test.skipIf(!golden || !real)('golden fusioni', () => {
    for (const c of golden!) {
      const a = real!.moves.find(m => m.key === c.a)!
      const b = real!.moves.find(m => m.key === c.b)!
      expect(resolveFusion(a, b, real!.fusions).key).toBe(c.fusionKey)
    }
  })
})

describe('moveDps', () => {
  test('formula di base (anteprima del gioco): dmg × 1,3 × livello × danno × classe × colpi / ricarica, più il critico atteso', () => {
    const m: MoveDef = { ...mv('razor-leaf'), arch: 'bolt', critBonus: 0 }
    const expected = m.dmg * 1.3 * moveLevelDmg(MOVE_LEVEL) * levelFactor(MOVE_LEVEL) * stats.damage * (m.cls === 'physical' ? stats.physical : stats.special)
      * (1 + stats.critChance * (stats.critDamage - 1)) * Math.max(1, Math.floor(m.count + stats.projectiles)) / (m.cd / stats.attackSpeed)
    expect(moveDps(m, stats, ctx)).toBeCloseTo(expected)
  })
  test('livello della mossa (gioco): mods.dmg = 1 + 0,08 × (L − 1), fattore 1 + 0,04 × (L − 1); fusioni +7 livelli', () => {
    expect(MOVE_LEVEL).toBe(8)
    expect(FUSION_LEVEL).toBe(1)
    expect(moveLevelDmg(1)).toBe(1)
    expect(moveLevelDmg(8)).toBeCloseTo(1.56)
    expect(levelFactor(8)).toBeCloseTo(1.28)
    expect(levelFactor(1, true)).toBeCloseTo(1.28)
    const m: MoveDef = { ...mv('tackle'), arch: 'bolt' }
    expect(moveDps(m, stats, { ...ctx, moveLevel: 8 }) / moveDps(m, stats, { ...ctx, moveLevel: 1 })).toBeCloseTo(1.56 * 1.28)
  })
  test('nova e trottola con impulsi: danno × 0,4 × impulsi; colpi per uso = impulsi', () => {
    const m: MoveDef = { ...mv('tackle'), arch: 'nova', critBonus: 0 }
    expect(moveDps({ ...m, pulses: 3 }, stats, ctx) / moveDps(m, stats, ctx)).toBeCloseTo(1.2)
    expect(moveDps({ ...m, arch: 'spin', pulses: 2 }, stats, ctx) / moveDps({ ...m, arch: 'spin' }, stats, ctx)).toBeCloseTo(0.8)
    expect(hitsPerUse({ ...m, pulses: 3 }, stats)).toBe(3)
    expect(hitsPerUse(m, stats)).toBe(1)
  })
  test('archetipi senza anteprima del gioco: clima/potenziamento/casuale non valutati (0), gli altri stimati', () => {
    expect([...ARCH_UNMODELED].sort()).toEqual(['buff', 'random', 'weather'])
    expect([...ARCH_DPS_ESTIMATED].sort()).toEqual(['orbit', 'trail', 'trap', 'vortex'])
    expect(moveDps(mv('rain-dance'), stats, ctx)).toBe(0)
    expect(hitsPerUse(mv('growth'), stats)).toBe(0)
    expect(moveDps({ ...mv('tackle'), arch: 'trap' }, stats, ctx)).toBeGreaterThan(0)
  })
  test('critico e megacritico attesi (gioco): oltre il 100% la parte in più megacritica', () => {
    const s = { ...stats, critChance: 0.5, megaCrit: 0, critDamage: 2 }
    expect(critFactor(s)).toBeCloseTo(1.5)
    expect(critFactor(s, 0.2)).toBeCloseTo(1.7)
    const mega = 2 * (1 + MEGA_CRIT_K * (2 - 1)) // 3
    // e = 1,3: 70% critico normale, 30% megacritico
    expect(critFactor({ ...s, megaCrit: 0.8 })).toBeCloseTo(1 + 0.7 * 1 + 0.3 * (mega - 1))
    expect(critFactor({ ...s, critChance: 3 })).toBeCloseTo(mega)
  })
  test('eliteDamage nel contesto dei boss: moltiplica il DPS (dmgMul)', () => {
    const m = mv('tackle')
    expect(moveDps(m, stats, { ...ctx, dmgMul: 1.3 }) / moveDps(m, stats, ctx)).toBeCloseTo(1.3)
  })
  test('power non scala più il danno (è già nel dmg delle mosse costruite dal gioco)', () => {
    const m: MoveDef = { ...mv('razor-leaf'), arch: 'bolt' }
    expect(moveDps({ ...m, power: 40 }, stats, ctx)).toBeCloseTo(moveDps({ ...m, power: 120 }, stats, ctx))
  })
  test('STAB ×1,25 sulle mosse del proprio tipo; Adattabilità ×1,5625 anche sulle Normale', () => {
    const m: MoveDef = { ...mv('ember'), arch: 'bolt' }
    const base = moveDps(m, stats, ctx)
    expect(moveDps(m, stats, { ...ctx, monTypes: ['fire'] }) / base).toBeCloseTo(STAB_MULT)
    expect(moveDps(m, stats, { ...ctx, monTypes: ['water'] })).toBeCloseTo(base)
    expect(moveDps(m, stats, { ...ctx, monTypes: ['fire'], adaptability: true }) / base).toBeCloseTo(STAB_ADAPTABILITY_MULT)
    const n: MoveDef = { ...m, type: 'normal' }
    expect(moveDps(n, stats, { ...ctx, monTypes: ['fire'], adaptability: true }) / moveDps(n, stats, ctx)).toBeCloseTo(STAB_ADAPTABILITY_MULT)
  })
  test('i proiettili valgono solo per gli archetipi che li usano; dash/aura non moltiplicano i colpi', () => {
    const m: MoveDef = { ...mv('tackle'), count: 1, critBonus: 0 }
    const p2 = { ...stats, projectiles: 2 }
    expect(moveDps({ ...m, arch: 'bolt' }, p2, ctx) / moveDps({ ...m, arch: 'bolt' }, stats, ctx)).toBeCloseTo(3)
    expect(moveDps({ ...m, arch: 'nova' }, p2, ctx)).toBeCloseTo(moveDps({ ...m, arch: 'nova' }, stats, ctx))
    expect(moveDps({ ...m, arch: 'dash', count: 3 }, stats, ctx)).toBeCloseTo(moveDps({ ...m, arch: 'dash', count: 1 }, stats, ctx))
    expect(ARCH_USES_PROJECTILES.has('cone')).toBe(false)
  })
  test('ricarica minima 0,12 s', () => {
    const m: MoveDef = { ...mv('tackle'), arch: 'bolt', cd: 0.1 }
    expect(moveDps(m, { ...stats, attackSpeed: 1 }, ctx)).toBeCloseTo(moveDps({ ...m, cd: MIN_COOLDOWN }, { ...stats, attackSpeed: 1 }, ctx))
  })
  test('raggi e coni scalano con la durata; raggio con power ≥ 110 ×1,3', () => {
    const m: MoveDef = { ...mv('tackle'), arch: 'beam', dur: 0.45, power: 100, critBonus: 0 }
    const a = moveDps(m, stats, ctx)
    expect(moveDps(m, { ...stats, duration: 2 }, ctx) / a).toBeCloseTo(2)
    expect(moveDps({ ...m, power: 110 }, stats, ctx) / a).toBeCloseTo(1.3)
    const c: MoveDef = { ...m, arch: 'cone', dur: 1 }
    expect(moveDps(c, { ...stats, duration: 1.5 }, ctx) / moveDps(c, stats, ctx)).toBeCloseTo(1.5)
  })
  test('nemici di una mappa: efficacia media pesata, superEffective solo sulla parte > 1', () => {
    const m: MoveDef = { ...mv('ember'), arch: 'bolt' }
    const s = { ...stats, superEffective: 1.2 }
    const mix = [{ types: ['grass' as const], w: 0.5 }, { types: ['water' as const], w: 0.5 }]
    expect(moveDps(m, s, { ...ctx, enemyMix: mix }) / moveDps(m, s, ctx)).toBeCloseTo(0.5 * 1.35 * 1.2 + 0.5 * 0.8)
  })
  test('danno subito dai nemici di una mappa (gioco): solo il primo tipo del nemico, limitato a [0,5; 1,6]', () => {
    expect(INCOMING_TYPE_IS_ESTIMATED).toBe(false)
    expect([INCOMING_MIN, INCOMING_MAX]).toEqual([0.5, 1.6])
    const f = incomingTypeFactor(['grass'], [{ types: ['fire'], w: 1 }], data.typeChart)
    expect(f).toBeCloseTo(typeEffectiveness('fire', ['grass'], data.typeChart))
    // il secondo tipo del nemico non conta
    expect(incomingTypeFactor(['grass'], [{ types: ['fire', 'water'], w: 1 }], data.typeChart)).toBeCloseTo(f)
    // pesi: media pesata
    const mix = incomingTypeFactor(['grass'], [{ types: ['fire'], w: 0.5 }, { types: ['normal'], w: 0.5 }], data.typeChart)
    expect(mix).toBeCloseTo(0.5 * f + 0.5)
    // limiti
    const chart = { ...data.typeChart, fire: { grass: 2, bug: 2 }, normal: { ghost: 0 } }
    expect(incomingTypeFactor(['grass', 'bug'], [{ types: ['fire'], w: 1 }], chart)).toBeCloseTo(1.6) // 1,8225
    expect(incomingTypeFactor(['ghost'], [{ types: ['normal'], w: 1 }], chart)).toBeCloseTo(0.5)
  })
  test('classe: usa il moltiplicatore della classe della mossa, non il bias del mon', () => {
    const s = { ...stats, physical: 1.3, special: 0.9 }
    const phys = mv('razor-leaf')
    const spec: MoveDef = { ...phys, cls: 'special' }
    expect(moveDps(phys, s, ctx) / moveDps(spec, s, ctx)).toBeCloseTo(1.3 / 0.9)
  })
  test('crit atteso', () => {
    const m: MoveDef = { ...mv('razor-leaf'), critBonus: 0 }
    const a = moveDps(m, { ...stats, critChance: 0, critDamage: 2 }, ctx)
    const b = moveDps(m, { ...stats, critChance: 0.5, critDamage: 2 }, ctx)
    expect(b / a).toBeCloseTo(1.5)
  })
  test('count + projectiles moltiplicano, minimo 1', () => {
    const m: MoveDef = { ...mv('tackle'), arch: 'bolt' }
    const one = moveDps({ ...m, count: 0 }, { ...stats, projectiles: 0 }, ctx)
    expect(one).toBeCloseTo(moveDps({ ...m, count: 1 }, { ...stats, projectiles: 0 }, ctx))
    expect(moveDps({ ...m, count: 1 }, { ...stats, projectiles: 2 }, ctx) / one).toBeCloseTo(3)
  })
  test('typeBoost del tipo della mossa', () => {
    const m = mv('ember')
    const base = moveDps(m, stats, ctx)
    expect(moveDps(m, { ...stats, typeBoost: { fire: 1.5 } }, ctx) / base).toBeCloseTo(1.5)
    expect(moveDps(m, { ...stats, typeBoost: { water: 1.5 } }, ctx)).toBeCloseTo(base)
  })
  test('tabella dei tipi convertita come nel gioco: 2 → ×1.35, 0.5 → ×0.8, 0 → ×0.5', () => {
    expect(TYPE_CHART_CONVERSION).toEqual({ 2: 1.35, 0.5: 0.8, 0: 0.5 })
    const m = mv('ember') // fire vs grass = 2, vs water = 0.5 (valori grezzi dei dati)
    const s = { ...stats, superEffective: 1.2 }
    const base = moveDps(m, s, ctx)
    expect(moveDps(m, s, { ...ctx, targetTypes: ['grass'] }) / base).toBeCloseTo(1.35 * 1.2)
    expect(moveDps(m, s, { ...ctx, targetTypes: ['water'] }) / base).toBeCloseTo(0.8)
    expect(moveDps(m, s, { ...ctx, targetTypes: ['normal'] }) / base).toBeCloseTo(1)
    const immune = { ...data.typeChart, fire: { ...data.typeChart.fire, ghost: 0 } }
    expect(moveDps(m, s, { typeChart: immune, targetTypes: ['ghost'] }) / base).toBeCloseTo(0.5)
  })
  test('bersaglio doppio tipo: prodotto dei valori convertiti; superEffective solo se il prodotto > 1', () => {
    const m = mv('ember')
    const s = { ...stats, superEffective: 1.5 }
    const base = moveDps(m, s, ctx)
    // 1.35 × 0.8 = 1.08 > 1 → bonus super efficace applicato
    expect(moveDps(m, s, { ...ctx, targetTypes: ['grass', 'water'] }) / base).toBeCloseTo(1.08 * 1.5)
  })
  test('prodotto della tabella dei tipi limitato a [0.4, 1.8]', () => {
    expect([TYPE_CHART_MIN, TYPE_CHART_MAX]).toEqual([0.4, 1.8])
    const m = mv('ember')
    const s = { ...stats, superEffective: 1 }
    const base = moveDps(m, s, ctx)
    const chart = { ...data.typeChart, fire: { grass: 2, bug: 2, water: 0.5, rock: 0.5, ghost: 0 } }
    expect(moveDps(m, s, { typeChart: chart, targetTypes: ['grass', 'bug'] }) / base).toBeCloseTo(1.8) // 1.8225
    expect(moveDps(m, s, { typeChart: chart, targetTypes: ['ghost', 'water'] }) / base).toBeCloseTo(0.4) // 0.5 × 0.8
    expect(moveDps(m, s, { typeChart: chart, targetTypes: ['ghost', 'ghost'] }) / base).toBeCloseTo(0.4) // 0.25
    expect(moveDps(m, s, { typeChart: chart, targetTypes: ['water', 'rock'] }) / base).toBeCloseTo(0.64)
  })
  test('cd zero non produce Infinity/NaN', () => {
    expect(Number.isFinite(moveDps({ ...mv('tackle'), cd: 0 }, stats, ctx))).toBe(true)
  })
})

describe('armorReduction / effectiveHp', () => {
  test('formula del gioco: armor / (armor + 45), non più stimata', () => {
    expect(ARMOR_IS_ESTIMATED).toBe(false)
    expect(armorReduction(0)).toBe(0)
    expect(armorReduction(45)).toBeCloseTo(0.5)
    expect(armorReduction(15)).toBeCloseTo(0.25)
    expect(armorReduction(135)).toBeCloseTo(0.75)
  })
  test('tetto 0.99999', () => {
    expect(ARMOR_MAX_REDUCTION).toBe(0.99999)
    expect(armorReduction(1e9)).toBe(0.99999)
    expect(armorReduction(Infinity)).toBe(0.99999)
  })
  test('armatura negativa: riduzione negativa (più danno subito), limitata a ARMOR_MIN_REDUCTION', () => {
    expect(ARMOR_MIN_REDUCTION).toBe(-4)
    expect(armorReduction(-9)).toBeCloseTo(-9 / 36) // −0.25: si subisce il 25% in più
    expect(armorReduction(-36)).toBeCloseTo(-4)
    // vicino e oltre la singolarità (−45) la formula esploderebbe o cambierebbe segno: si usa il minimo
    for (const a of [-40, -44.999, -45, -46, -90, -1e9, -Infinity]) expect(armorReduction(a), String(a)).toBe(-4)
    expect(armorReduction(NaN)).toBe(0)
  })
  test('monotona non decrescente su tutto il dominio', () => {
    let prev = -Infinity
    for (const a of [-1e6, -90, -45, -40, -36, -20, -5, 0, 1, 5, 10, 50, 100, 1000, 1e6]) {
      const r = armorReduction(a)
      expect(r).toBeGreaterThanOrEqual(ARMOR_MIN_REDUCTION)
      expect(r).toBeLessThanOrEqual(ARMOR_MAX_REDUCTION)
      expect(r).toBeGreaterThanOrEqual(prev)
      prev = r
    }
  })
  test('EHP con armatura negativa: minore ma finito e positivo', () => {
    const neg = effectiveHp({ ...stats, armor: -20 }, armorReduction)
    expect(neg).toBeLessThan(effectiveHp({ ...stats, armor: 0 }, armorReduction))
    expect(neg).toBeGreaterThan(0)
    expect(Number.isFinite(effectiveHp({ ...stats, armor: -45 }, armorReduction))).toBe(true)
  })
  test('EHP cresce con evasione', () => {
    expect(effectiveHp({ ...stats, evasion: 0.2 }, armorReduction)).toBeGreaterThan(effectiveHp(stats, armorReduction))
  })
  test('EHP cresce con armatura e scudo', () => {
    const base = effectiveHp(stats, armorReduction)
    expect(effectiveHp({ ...stats, armor: 50 }, armorReduction)).toBeGreaterThan(base)
    expect(effectiveHp({ ...stats, shieldMax: 30 }, armorReduction)).toBeCloseTo(base + 30 / (1 - armorReduction(stats.armor)) / (1 - Math.min(stats.evasion, 0.95)))
  })
  test('evasione limitata a 0.95 e niente divisione per zero', () => {
    const e = effectiveHp({ ...stats, evasion: 5 }, armorReduction)
    expect(Number.isFinite(e)).toBe(true)
    expect(Number.isFinite(effectiveHp({ ...stats, armor: 1 }, () => 1))).toBe(true)
  })
})

describe('fusioni (formula del gioco)', () => {
  test('costanti: stima tolta, dmg base 17, ricarica minima 0,3', () => {
    expect(FUSION_IS_ESTIMATED).toBe(false)
    expect(FUSION_BASE_DMG).toBe(17)
    expect(FUSION_MIN_COOLDOWN).toBe(0.3)
  })
  test('fusione = mossa a sé: 17 × power × 1,3 × mods sommati delle mosse d\'origine × livello × classe × colpi / ricarica', () => {
    const f = data.fusions.find(x => x.key === 'fu-1')! // speciale, Planta, cd 3,4, hits 4,6
    const a = mv('razor-leaf'), b = mv('solar-beam')
    const mods = 2 * moveLevelDmg(MOVE_LEVEL) - 1 // 2,12
    expect(mods).toBeCloseTo(2.12)
    const expected = FUSION_BASE_DMG * f.power * 1.3 * mods * levelFactor(FUSION_LEVEL, true) * fusionAreaCdFactor(stats.area, f.cd)
      * stats.damage * stats.special * f.hits * critFactor(stats) / f.cd
    expect(fusionDps(f, a, b, stats, ctx)).toBeCloseTo(expected)
    // non dipende dal dmg delle mosse d'origine
    expect(fusionDps(f, { ...a, dmg: 999 }, b, stats, ctx)).toBeCloseTo(expected)
    expect(fusionDps({ ...f, power: 1.5 }, a, b, stats, ctx) / expected).toBeCloseTo(1.5)
  })
  test('STAB e bonus di tipo sul tipo della fusione; ricarica max(0,3, cd / velocità d\'attacco)', () => {
    const f = data.fusions.find(x => x.key === 'fu-1')!
    const a = mv('razor-leaf'), b = mv('solar-beam')
    const base = fusionDps(f, a, b, stats, ctx)
    expect(fusionDps(f, a, b, stats, { ...ctx, monTypes: ['grass'] }) / base).toBeCloseTo(STAB_MULT)
    expect(fusionDps(f, a, b, { ...stats, typeBoost: { grass: 1.2 } }, ctx) / base).toBeCloseTo(1.2)
    const fast = { ...stats, attackSpeed: 100 }
    expect(fusionDps({ ...f, cd: 1 }, a, b, fast, ctx) / fusionDps({ ...f, cd: 2 }, a, b, fast, ctx)).toBeCloseTo(1) // entrambe a 0,3 s
  })
  test('compensazione di area e ricarica (gioco)', () => {
    expect(fusionAreaCdFactor(1, 2)).toBe(1) // raggio 1,25 ≤ 3,4
    const r = 1.25 * 4 ** 0.9
    expect(fusionAreaCdFactor(4, 2)).toBeCloseTo((r / 3.4) ** 0.7)
    expect(fusionAreaCdFactor(1, 0.15)).toBeCloseTo(0.3 / 0.15)
    expect(fusionAreaCdFactor(1, 0.05)).toBeCloseTo(0.3 / 0.12)
  })
  test('tipo e classe: glitch i suoi; reazione il tipo del primo della coppia; classe delle mosse se uguale', () => {
    const steam = data.fusions.find(x => x.key === 're-steam')!
    expect(fusionTypeCls(steam, mv('ember'), mv('bubble'))).toEqual({ type: 'water', cls: 'special' })
    const fu2 = data.fusions.find(x => x.key === 'fu-2')!
    // water-gun speciale + bite fisico: classi diverse → classe della fusione
    expect(fusionTypeCls(fu2, mv('water-gun'), mv('bite'))).toEqual({ type: 'water', cls: 'physical' })
    const ty = data.fusions.find(x => x.key === 'ty-grass')!
    // razor-leaf e vine-whip entrambe fisiche → fisica, anche se la fusione dice speciale
    expect(fusionTypeCls(ty, mv('razor-leaf'), mv('vine-whip'))).toEqual({ type: 'grass', cls: 'physical' })
    const g = data.fusions.find(x => x.key === 'glitch')!
    expect(fusionTypeCls(g, mv('ember'), mv('ember'))).toEqual({ type: 'normal', cls: 'physical' })
  })
})

describe('miglioramenti dei livelli, ★ e copie delle fusioni (gioco)', () => {
  const arch = data.archetypes!
  test('valore atteso a rarità comune: 2 statistiche a caso su k', async () => {
    const { BASE_MODS, UPGRADE_COMMON, expectedMods, upgradeChance } = await import('../../src/engine/combat')
    expect(upgradeChance(['dmg', 'cd', 'area', 'crit'], 'dmg')).toBe(0.5)
    expect(upgradeChance(['cd', 'dur'], 'cd')).toBe(1)
    expect(upgradeChance(['cd', 'dur'], 'dmg')).toBe(0)
    expect(upgradeChance(undefined, 'dmg')).toBe(0)
    const m = expectedMods(['dmg', 'cd', 'area', 'crit'], 7)
    expect(m.dmg).toBeCloseTo(1 + 0.08 * 7 + UPGRADE_COMMON.dmg * 0.5 * 7)
    expect(m.cd).toBeCloseTo((1 - 0.08 * 0.5) ** 7)
    expect(m.area).toBeCloseTo(1 + 0.15 * 3.5)
    expect(m.crit).toBeCloseTo(0.05 * 3.5)
    expect(m.count).toBe(0)
    // senza lista: solo +0,08 di danno per livello
    expect(expectedMods(undefined, 7)).toEqual({ ...BASE_MODS, dmg: 1 + 0.08 * 7 })
  })
  test('mods della fusione: danno/area/durata a + b − 1, ricarica a × b, colpi e critico a + b', async () => {
    const { mergeMods } = await import('../../src/engine/combat')
    const a = { dmg: 1.5, cd: 0.8, count: 1, area: 1.2, dur: 1.1, crit: 0.05 }
    const b = { dmg: 1.3, cd: 0.9, count: 2, area: 1.3, dur: 1.4, crit: 0.1 }
    const m = mergeMods(a, b)
    expect(m.dmg).toBeCloseTo(1.8); expect(m.cd).toBeCloseTo(0.72); expect(m.count).toBe(3)
    expect(m.area).toBeCloseTo(1.5); expect(m.dur).toBeCloseTo(1.5); expect(m.crit).toBeCloseTo(0.15)
  })
  test('i miglioramenti aumentano il DPS delle mosse (e senza archetipi resta il solo +0,08)', () => {
    const plain = moveDps(mv('tackle'), stats, ctx)
    const up = moveDps(mv('tackle'), stats, { ...ctx, archetypes: arch })
    expect(up).toBeGreaterThan(plain)
  })
  test('★ delle fusioni: più ★, più DPS; oltre ★5 nessun effetto', async () => {
    const { FUSION_MAX_STARS } = await import('../../src/engine/combat')
    const f = data.fusions.find(x => x.key === 'fu-2')!
    const c = { ...ctx, archetypes: arch }
    const d = [1, 2, 3, 4, 5].map(st => fusionDps(f, mv('water-gun'), mv('bite'), stats, c, st))
    for (let i = 1; i < d.length; i++) expect(d[i]).toBeGreaterThan(d[i - 1])
    expect(fusionDps(f, mv('water-gun'), mv('bite'), stats, c, 9)).toBeCloseTo(d[FUSION_MAX_STARS - 1])
  })
  test('fusione che si ripete: copie al 70% solo contro più nemici', async () => {
    const { FUSION_REPEAT_DMG, expectedRepeatCopies } = await import('../../src/engine/combat')
    const f = data.fusions.find(x => x.key === 'fu-1')!
    expect(f.repeats).toBe(true)
    const a = mv('razor-leaf'), b = mv('solar-beam')
    const c = { ...ctx, archetypes: arch }
    const once = fusionDps({ ...f, repeats: false }, a, b, stats, c, 5)
    const copies = expectedRepeatCopies(a, b, 5, MOVE_LEVEL, stats, c)
    expect(copies).toBeGreaterThan(0)
    expect(copies).toBeLessThanOrEqual(2)
    expect(fusionDps(f, a, b, stats, c, 5)).toBeCloseTo(once * (1 + FUSION_REPEAT_DMG * copies))
    expect(fusionDps(f, a, b, stats, { ...c, single: true }, 5)).toBeCloseTo(once)
    // con proiettili ≥ 2 le copie sono sempre 2
    expect(expectedRepeatCopies(a, b, 1, 1, { ...stats, projectiles: 2 }, c)).toBe(2)
    // senza miglioramenti di colpi né proiettili: nessuna copia
    expect(expectedRepeatCopies(a, b, 1, 1, { ...stats, projectiles: 0 }, c)).toBe(0)
  })
})
