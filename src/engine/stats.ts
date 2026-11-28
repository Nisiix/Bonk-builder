import type { Mon, MoveClass, StatBlock, StatKey } from './types'

/**
 * Blocco iniziale, come nel gioco: partono da 1 attackSpeed, area, duration, projSpeed, knockback,
 * xpGain, gold, statusDamage, healing, superEffective, eliteDamage, powerup e anche difficulty,
 * jumpHeight, statusChance, enemyAmount, eliteSpawn, slam; tutte le altre da 0. Scritto come letterale a forma fissa (non aggiungendo chiavi una per volta): così V8
 * non lo mette in "dictionary mode" e le copie in applyMods restano veloci (percorso caldo
 * dell'ottimizzatore).
 */
const blankBlock = (): StatBlock => ({
  typeBoost: {},
  maxHp: 0, regen: 0, armor: 0, evasion: 0, shieldMax: 0, moveSpeed: 0, damage: 0, physical: 0, special: 0,
  attackSpeed: 1, projectiles: 0, area: 1, duration: 1, projSpeed: 1, critChance: 0, critDamage: 0,
  lifesteal: 0, thorns: 0, knockback: 1, pickupRange: 0, xpGain: 1, gold: 1, luck: 0, difficulty: 1,
  eliteDamage: 1, extraJumps: 0, jumpHeight: 1, statusChance: 1, statusDamage: 1, healing: 1,
  superEffective: 1, flinch: 0, bounces: 0, enemyAmount: 1, megaCrit: 0, overheal: 0, powerup: 1,
  eliteSpawn: 1, slam: 1,
})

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

  const block = blankBlock()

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

/** Soglie della Madurez: le linee che evolvono meno crescono ai livelli 24 e 44 (gioco). */
export const MATURITY_LEVELS = [24, 44] as const

/**
 * Crescita usata dal gioco per le statistiche (`evoStage + growth`, al massimo 2): ogni evoluzione o
 * Madurez dà +12% di danno e PS. Il livello del giocatore conta solo tramite la Madurez; lo stadio
 * evolutivo del Pokémon scelto viene dai dati. Stima: la Madurez si somma allo stadio fino a 2.
 */
export function growthStage(level: number, evoStage = 0): number {
  const maturity = MATURITY_LEVELS.filter(l => level >= l).length
  return Math.min(2, Math.max(0, evoStage) + maturity)
}

/**
 * Livello usato per la build di fine partita. Conta solo per la crescita (Madurez a 24 e 44): da 44 in
 * su il Pokémon è completamente cresciuto, quindi ogni livello di fine partita dà lo stesso risultato.
 */
export const ENDGAME_LEVEL = 50
