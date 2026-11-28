/**
 * FIXTURE DI TEST — NON SONO DATI DEL GIOCO.
 *
 * Dataset sintetico, generato in modo deterministico (PRNG con seme fisso), con le DIMENSIONI
 * realistiche del gioco (≈151 Pokémon, ~40 mosse apprendibili, ~165 mosse, ~165 fusioni,
 * ~190 strumenti, ~32 Reliquie, ~100 passive). Serve solo a misurare le prestazioni
 * dell'ottimizzatore: chiavi, nomi e numeri sono tutti INVENTATI.
 */
import type { FusionDef, GameData, ItemDef, Mod, Mon, MoveDef, PassiveDef, PkType, RelicDef, StatKey } from '../../src/engine/types'

/** mulberry32: PRNG deterministico (solo per i test; il motore non usa numeri casuali). */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const TYPES: PkType[] = ['normal', 'fire', 'water', 'grass', 'electric', 'ice', 'fighting', 'poison', 'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy']

const MOD_POOL: { stat: StatKey; add?: [number, number]; mul?: [number, number] }[] = [
  { stat: 'maxHp', add: [5, 30] },
  { stat: 'regen', add: [0.1, 0.8] },
  { stat: 'armor', add: [1, 5] },
  { stat: 'evasion', add: [0.01, 0.05] },
  { stat: 'shieldMax', add: [5, 25] },
  { stat: 'moveSpeed', mul: [1.02, 1.1] },
  { stat: 'damage', add: [0.03, 0.15] },
  { stat: 'damage', mul: [1.03, 1.15] },
  { stat: 'physical', add: [0.03, 0.15] },
  { stat: 'special', add: [0.03, 0.15] },
  { stat: 'attackSpeed', mul: [1.02, 1.12] },
  { stat: 'attackSpeed', mul: [0.85, 0.95] },
  { stat: 'projectiles', add: [1, 1] },
  { stat: 'area', mul: [1.03, 1.15] },
  { stat: 'critChance', add: [0.02, 0.08] },
  { stat: 'critDamage', add: [0.05, 0.25] },
  { stat: 'lifesteal', add: [0.005, 0.02] },
  { stat: 'pickupRange', add: [0.5, 2] },
  { stat: 'gold', mul: [1.05, 1.2] },
  { stat: 'luck', add: [1, 3] },
]

export function makeScaleData(seed = 20261128): GameData {
  const r = rng(seed)
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)]
  const between = (lo: number, hi: number) => lo + r() * (hi - lo)
  const round = (x: number, d = 3) => Math.round(x * 10 ** d) / 10 ** d
  const mods = (n: number): Mod[] => Array.from({ length: n }, () => {
    const m = pick(MOD_POOL)
    return m.add ? { stat: m.stat, add: round(between(...m.add)) } : { stat: m.stat, mul: round(between(...m.mul!)) }
  })

  const archs: MoveDef['arch'][] = ['strike', 'lob', 'wave', 'strike', 'lob', 'buff', 'weather']
  const moves: MoveDef[] = Array.from({ length: 165 }, (_, i) => {
    const arch = pick(archs)
    const t = pick(TYPES)
    return {
      key: `mv-${i}`, name: `Movimiento ${i}`, type: t, ...(r() < 0.1 ? { type2: pick(TYPES) } : {}),
      cls: r() < 0.5 ? 'physical' : 'special', arch,
      dmg: arch === 'buff' ? 0 : round(between(4, 32), 1), cd: round(between(0.5, 6), 2),
      count: r() < 0.2 ? 1 + Math.floor(r() * 3) : 1, area: round(between(0.8, 3), 2), speed: round(between(4, 16), 1),
      dur: round(between(0, 6), 1), pierce: Math.floor(r() * 4), status: r() < 0.2 ? 'burn' : null,
      statusChance: round(r() * 0.3, 2), drain: r() < 0.1 ? 0.3 : 0, critBonus: r() < 0.2 ? 0.1 : 0,
      flinch: r() < 0.1 ? 0.2 : 0, power: round(between(0.8, 1.3), 2),
    }
  })

  const fusions: FusionDef[] = []
  for (let i = 0; i < 120; i++) {
    const a = pick(moves), b = pick(moves)
    fusions.push({ key: `fu-${i}`, kind: 'signature', moves: [a.key, b.key], type: a.type, cls: a.cls, cd: round(between(2, 5), 2), power: round(between(0.9, 1.4), 2), hits: round(between(1, 5), 1), name: `Fusión ${i}`, desc: 'Fusión sintética.' })
  }
  for (let i = 0; i < 26; i++) {
    fusions.push({ key: `re-${i}`, kind: 'reaction', pair: [[pick(TYPES)], [pick(TYPES), pick(TYPES)]], type: pick(TYPES), cls: 'special', cd: 3, power: round(between(1, 1.3), 2), hits: 2, name: `Reacción ${i}`, desc: 'Reacción sintética.' })
  }
  for (const t of TYPES) fusions.push({ key: `ty-${t}`, kind: 'type', type: t, cls: 'special', cd: 2.5, power: 1.05, hits: 3, member: 2, name: `Fusión ${t}`, desc: 'Fusión de tipo.' })
  fusions.push({ key: 'glitch', kind: 'glitch', type: 'normal', cls: 'physical', cd: 4, power: 0.7, hits: 1, name: 'Glitch', desc: 'Fusión fallida.' })

  const items: ItemDef[] = Array.from({ length: 190 }, (_, i) => ({
    key: `it-${i}`, name: `Objeto ${i}`, desc: 'Objeto sintético.', rarity: Math.floor(r() * 5) as ItemDef['rarity'],
    mods: r() < 0.15 ? [] : mods(1 + Math.floor(r() * 3)), max: 1 + Math.floor(r() * 5),
  }))

  const relics: RelicDef[] = Array.from({ length: 32 }, (_, i) => ({
    key: `rl-${i}`, name: `Reliquia ${i}`, rarity: 1 + Math.floor(r() * 4), mods: r() < 0.2 ? [] : mods(1 + Math.floor(r() * 2)),
    passiveName: `Pasiva ${i}`, passiveDesc: 'Pasiva sintética.', params: (r() < 0.3 ? { cd: 10 } : {}) as Record<string, number>,
  }))

  const passives: PassiveDef[] = Array.from({ length: 100 }, (_, i) => ({
    key: `ps-${i}`, name: `Habilidad ${i}`, desc: 'Habilidad sintética.', mods: r() < 0.3 ? [] : mods(1), hasTick: r() < 0.2,
  }))

  const mons: Mon[] = Array.from({ length: 151 }, (_, i) => {
    const learnable = new Set<string>()
    const n = 30 + Math.floor(r() * 16) // 30–45
    while (learnable.size < n) learnable.add(pick(moves).key)
    const t1 = pick(TYPES)
    const types: Mon['types'] = r() < 0.5 ? [t1] : [t1, pick(TYPES)]
    const stat = () => Math.round(between(30, 120))
    return {
      key: `mon-${i}`, name: `Pokémon ${i}`, types, base: { hp: stat(), atk: stat(), def: stat(), spa: stat(), spd: stat(), spe: stat() },
      ...(r() < 0.9 ? { passive: pick(passives).key } : {}), learnable: [...learnable],
    }
  })
  // Un Pokémon con esattamente 40 mosse apprendibili, per il test di prestazioni.
  mons[0] = { ...mons[0], key: 'scale-mon', learnable: moves.slice(0, 120).filter((_, i) => i % 3 === 0).map(m => m.key) }

  const typeChart = Object.fromEntries(TYPES.map(a => [a, Object.fromEntries(TYPES.filter(() => r() < 0.3).map(b => [b, pick([0.5, 2, 2, 0.5, 0])]))])) as GameData['typeChart']

  return { version: 'scale-fixture', extractedAt: '2026-11-28T00:00:00.000Z', mons, moves, fusions, items, relics, passives, typeChart, dict: {} }
}
