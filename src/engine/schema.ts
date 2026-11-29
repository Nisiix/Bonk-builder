import { z } from 'zod'
import type { GameData, PkType, StatKey } from './types'

export const PK_TYPES = [
  'normal', 'fire', 'water', 'grass', 'electric', 'ice', 'fighting', 'poison', 'ground',
  'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy',
] as const satisfies readonly PkType[]

export const STAT_KEYS = [
  'maxHp', 'regen', 'armor', 'evasion', 'shieldMax', 'moveSpeed', 'damage', 'physical', 'special',
  'attackSpeed', 'projectiles', 'area', 'duration', 'projSpeed', 'critChance', 'critDamage',
  'lifesteal', 'thorns', 'knockback', 'pickupRange', 'xpGain', 'gold', 'luck', 'difficulty',
  'eliteDamage', 'extraJumps', 'jumpHeight', 'statusChance', 'statusDamage', 'healing',
  'superEffective', 'flinch', 'bounces', 'enemyAmount', 'megaCrit', 'overheal', 'powerup',
  'eliteSpawn', 'slam',
] as const satisfies readonly StatKey[]

export const MOVE_CLASSES = ['physical', 'special'] as const
export const MOVE_ARCHS = [
  'strike', 'lob', 'wave', 'fusion', 'weather', 'buff', 'barrage', 'meteor', 'vortex', 'boomerang', 'cone', 'dash', 'nova',
  'spin', 'bolt', 'homing', 'aura', 'beam', 'smite', 'drain', 'orbit', 'chain', 'random', 'orb', 'trail', 'trap',
] as const
export const FUSION_KINDS = ['signature', 'reaction', 'type', 'glitch'] as const

const pkType = z.enum(PK_TYPES)
const statKey = z.enum(STAT_KEYS)
const moveClass = z.enum(MOVE_CLASSES)

const mod = z.strictObject({ stat: statKey, add: z.number().optional(), mul: z.number().optional() })

const baseStats = z.strictObject({
  hp: z.number(), atk: z.number(), def: z.number(), spa: z.number(), spd: z.number(), spe: z.number(),
})

const mon = z.strictObject({
  key: z.string(),
  name: z.string(),
  types: z.union([z.tuple([pkType]), z.tuple([pkType, pkType])]),
  base: baseStats,
  passive: z.string().optional(),
  learnable: z.array(z.string()),
  evoStage: z.number().optional(),
  lineBase: baseStats.optional(),
  evoFrom: z.string().optional(),
  evoLevels: z.array(z.number().int().positive()).optional(),
  kit: z.array(z.string()).optional(),
  learnLevels: z.record(z.string(), z.number()).optional(),
})

const moveDef = z.strictObject({
  key: z.string(), name: z.string(), type: pkType, type2: pkType.optional(), cls: moveClass,
  arch: z.enum(MOVE_ARCHS),
  dmg: z.number(), cd: z.number(), count: z.number(), area: z.number(), speed: z.number(), dur: z.number(),
  pierce: z.number(), status: z.string().nullable(), statusChance: z.number(), drain: z.number(),
  critBonus: z.number(), flinch: z.number(), power: z.number(), pulses: z.number().optional(),
})

const fusionDef = z.strictObject({
  key: z.string(),
  kind: z.enum(FUSION_KINDS),
  moves: z.tuple([z.string(), z.string()]).optional(),
  pair: z.tuple([z.array(pkType), z.array(pkType)]).optional(),
  type: pkType, type2: pkType.optional(), cls: moveClass,
  cd: z.number(), power: z.number(), hits: z.number(), member: z.number().optional(),
  name: z.string(), desc: z.string(), repeats: z.boolean().optional(),
})

export const UPGRADE_STATS = ['dmg', 'cd', 'count', 'area', 'speed', 'dur', 'pierce', 'crit', 'status', 'bounce'] as const
const archetypeDef = z.strictObject({ stats: z.array(z.enum(UPGRADE_STATS)) })

const itemDef = z.strictObject({
  key: z.string(), name: z.string(), desc: z.string(),
  rarity: z.literal([0, 1, 2, 3, 4]),
  mods: z.array(mod), max: z.number(),
})

const relicDef = z.strictObject({
  key: z.string(), name: z.string(), rarity: z.number(), mods: z.array(mod),
  passiveName: z.string(), passiveDesc: z.string(), params: z.record(z.string(), z.number()),
})

const passiveDef = z.strictObject({
  key: z.string(), name: z.string(), desc: z.string(), mods: z.array(mod), hasTick: z.boolean(),
  typeBoost: z.partialRecord(pkType, z.number()).optional(), dmgTaken: z.number().optional(), conditional: z.boolean().optional(),
})

const vitaminDef = z.strictObject({
  key: z.string(), name: z.string(), desc: z.string(), stat: statKey, per: z.number(), kind: z.enum(['add', 'mul']),
  extra: z.array(z.strictObject({ stat: statKey, mul: z.number() })).optional(), dice: z.boolean().optional(),
})

const speciesExtra = z.strictObject({
  mon: z.string(), passive: z.string().optional(), mods: z.array(mod), rain: z.array(mod).optional(),
})

const mapDef = z.strictObject({
  key: z.string(), name: z.string(), desc: z.string(), types: z.array(pkType), late: z.array(pkType),
  enemies: z.array(z.strictObject({ mon: z.string(), w: z.number() })),
  bosses: z.array(z.string()), legendaries: z.array(z.string()), weather: z.array(z.string()),
  guardians: z.array(z.array(z.string())).optional(), sanctuary: z.strictObject({ legendaries: z.array(z.string()) }).optional(),
  size: z.number().positive().optional(),
})

const labUpgrade = z.strictObject({
  key: z.string(), name: z.string(), desc: z.string(), max: z.number(), stat: statKey.optional(), per: z.number().optional(),
})

/** Validazione di data/game-data.json: ricalca esattamente `GameData` (verificato con expectTypeOf nei test). */
const num = z.number().finite()
const nums = z.array(num).min(1)
export const directorDef = z.strictObject({
  stageSeconds: num, timeOffset: nums, timeOffsetRamp: num,
  hpZone: nums, hpQuad: nums, hpLin: num, hpDelay1: num, early: num, earlyExtra: num, earlyUntil: num,
  enemyHpBase: num, enemyHpPerBst: num, enemyDmgBase: num, enemyDmgAtkDiv: num, enemyDmgSpaDiv: num,
  dmgLin: num, dmgZone: nums, late: nums, lateEnd: nums,
  incomeBase: num, incomeLin: num, incomePow: num, incomeExp: num, incomeStage: num, costPerBst: num,
  capBase: num, capLin: num, capQuad: num, capStage: num, maxEnemies: num,
  eliteBase: num, eliteMin: num, eliteStage: num, eliteHp: num, eliteDmg: num,
  eliteDifficulty: num.optional(), eliteSafeSecs: num.optional(),
  swarmHp: num, swarmDmg: num, swarmIncome: num,
  hitCap: num, hitIframes: num, dodgeIframes: num,
})

export const difficultyDef = z.strictObject({
  tier: z.number().int().min(0), name: z.string(),
  enemyHp: num, enemyDmg: num, enemySpeed: num, enemyAmount: num, cap: num, elite: num,
  events: num, eventsEarly: num, xpMult: num, stardust: num,
})

const numRecord = <K extends string>(keys: readonly K[]) => z.strictObject(Object.fromEntries(keys.map(k => [k, num])) as Record<K, typeof num>)
export const bossFightDef = z.strictObject({
  guardianSecs: nums, legendarySecs: num, capSecs: nums, capBank: num, tierK: num, hpCap: num, zoneHp: nums, minMinutes: num, bossHp: num,
  sanctuaryStage: num, sanctuaryMinutes: num, sanctuaryHp: nums, exhaustAfter: num, exhaustBase: num, exhaustSecs: num,
})
export const bossStrikeDef = z.strictObject({
  bossDmg: num, hits: z.array(z.array(num).length(3)).min(1), bigFloor: num, strikeTier: nums, floorMitigation: num,
  evade: num.optional(), wound: nums.optional(), woundHeal: num.optional(),
})
export const ENDLESS_KEYS = [
  'clockKnee', 'clockSlope', 'vtKnee', 'vtSlope', 'incomeRamp', 'incomeRampSecs', 'incomeCata', 'incomeApoc', 'cataclysm', 'apocalypse',
  'hpLin', 'hpQuad', 'hpQuadDelay', 'hpCube', 'growFrom', 'hpGrow', 'night', 'hpNight', 'dmgLin', 'dmgLin2', 'dmgGrow', 'dmgNight',
  'hpKCata', 'hpKApoc', 'hpKApoc2', 'dmgKCata', 'dmgKApoc', 'dmgKApoc2', 'healMin', 'healRate', 'collapse', 'collapseEnd',
  'capMin', 'eliteMax', 'eliteBase', 'eliteMin',
] as const
export const endlessDef = numRecord(ENDLESS_KEYS).extend({ healDecayFloor: num.optional(), healDecayRate: num.optional(), healDecayFrom: num.optional() })
export const overtimeDef = z.strictObject({
  roundSecs: num, maxRounds: num, mult: nums, rate0: num, rateGrow: num, rateMax: num, amountMax: num, bodies: num,
  weightSecs: num, weightMax: num, hpMul: num, hpPerMin: num, dmgPerMin: num, late: num, lateHp: num, lateDmg: num,
  eliteEvery: num, elites0: num, eliteGrow: num, drainFrom: num, healEnd: num, healFloor: num,
})

export const gameDataSchema = z.strictObject({
  version: z.string(),
  extractedAt: z.string(),
  mons: z.array(mon),
  moves: z.array(moveDef),
  fusions: z.array(fusionDef),
  items: z.array(itemDef),
  relics: z.array(relicDef),
  passives: z.array(passiveDef),
  typeChart: z.record(pkType, z.partialRecord(pkType, z.number())),
  dict: z.record(z.string(), z.string()).optional(),
  maps: z.array(mapDef).optional(),
  lab: z.array(labUpgrade).optional(),
  vitamins: z.array(vitaminDef).optional(),
  speciesExtras: z.array(speciesExtra).optional(),
  archetypes: z.partialRecord(z.enum(MOVE_ARCHS), archetypeDef).optional(),
  director: directorDef.optional(),
  difficulties: z.array(difficultyDef).min(1).optional(),
  bossFights: bossFightDef.optional(),
  bossStrikes: bossStrikeDef.optional(),
  endless: endlessDef.optional(),
  overtime: overtimeDef.optional(),
}) satisfies z.ZodType<GameData>
