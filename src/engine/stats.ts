import type { Mon, MoveClass, StatBlock, StatKey } from './types'

/** Statistiche moltiplicative: partono da 1. Tutte le altre partono da 0. */
const MULTIPLIER_KEYS: StatKey[] = [
  'attackSpeed', 'area', 'duration', 'projSpeed', 'knockback', 'xpGain', 'gold',
  'statusDamage', 'healing', 'superEffective', 'eliteDamage', 'powerup',
]

const ALL_KEYS: StatKey[] = [
  'maxHp', 'regen', 'armor', 'evasion', 'shieldMax', 'moveSpeed', 'damage', 'physical', 'special',
  'attackSpeed', 'projectiles', 'area', 'duration', 'projSpeed', 'critChance', 'critDamage',
  'lifesteal', 'thorns', 'knockback', 'pickupRange', 'xpGain', 'gold', 'luck', 'difficulty',
  'eliteDamage', 'extraJumps', 'jumpHeight', 'statusChance', 'statusDamage', 'healing',
  'superEffective', 'flinch', 'bounces', 'enemyAmount', 'megaCrit', 'overheal', 'powerup',
  'eliteSpawn', 'slam',
]

const classValues = (mon: Mon) => {
  const b = mon.base
  const total = b.hp + b.atk + b.def + b.spa + b.spd + b.spe
  const norm = (x: number) => (x / total) * 6
  return {
    norm,
    physical: Math.max(0.85, 1.02 + 0.3 * (norm(b.atk) - 1)),
    special: Math.max(0.85, 1.02 + 0.3 * (norm(b.spa) - 1)),
  }
}

export function computeBaseStats(
  mon: Mon,
  level: number,
  extra: Partial<Record<StatKey, number>> = {},
): StatBlock {
  const { norm, physical, special } = classValues(mon)
  const b = mon.base
  const s = 1 + level * 0.12

  const block = { typeBoost: {} } as StatBlock
  for (const k of ALL_KEYS) block[k] = MULTIPLIER_KEYS.includes(k) ? 1 : 0

  block.maxHp = Math.round((70 + 45 * norm(b.hp)) * s)
  block.regen = 0.25 + 0.25 * norm(b.hp)
  block.armor = 6 * norm(b.def) + 3 * norm(b.spd)
  block.evasion = 0.02 + 0.02 * norm(b.spe)
  block.moveSpeed = 0.92 + 0.12 * norm(b.spe)
  block.damage = s
  block.physical = physical
  block.special = special
  block.critChance = 0.05
  block.critDamage = 1.75
  block.pickupRange = 6

  for (const k of Object.keys(extra) as StatKey[]) block[k] += extra[k] ?? 0
  return block
}

export function classBias(mon: Mon): MoveClass | null {
  const { physical, special } = classValues(mon)
  if (Math.abs(physical - special) < 0.05) return null
  return physical > special ? 'physical' : 'special'
}
