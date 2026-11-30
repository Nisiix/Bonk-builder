/**
 * Strumento a caso (casse, altare maledetto, Poké Ball maledetta, Fossile Helix, casse gratis): numeri letti dai
 * bundle del gioco v0.10.42, riscritti con parole nostre.
 *
 * Rarità (0 comune … 4 leggendaria), con F = fortuna + 10, s = F / 100 e c = livello + F / 8 + 12 × (zona − 1):
 * peso della rarità r = base[r] × crescita[r](s) × rampa[r](c), dove rampa(a, b) = (c − a) / (b − a) tra 0 e 1.
 * Le rarità sotto il minimo pesano × 1e-4; quelle senza strumenti prendibili 0. Dentro la rarità ogni strumento pesa
 * (strumento di tipo: × 4 se il tipo è uno dei tuoi, × 0,35 altrimenti) × peso della sua categoria.
 * Categoria: una lista fissa, altrimenti la prima (nell'ordine danno, alternativa, utilità, difesa) tra le
 * statistiche che lo strumento alza; nessuna → alternativa.
 */
import type { StatKey } from '../src/engine/types'

export type ItemCategory = 'dmg' | 'alt' | 'util' | 'def'

export const ROLL_LUCK_BONUS = 10
export const RARITY_BASE = [70, 24, 5, 0.9, 0.12] as const
/** Esponente di (1 + s) per rarità (la comune è divisa per 1 + s, la non comune × 1 + s / 2). */
export const RARITY_LUCK_POW = [-1, 0, 2, 3, 4] as const
export const UNCOMMON_LUCK_HALF = 0.5
export const RARITY_RAMP: readonly (readonly [number, number] | null)[] = [null, null, [3, 10], [8, 18], [14, 26]]
export const RAMP_LUCK_DIV = 8
export const RAMP_ZONE_STEP = 12
export const BELOW_MIN_WEIGHT = 1e-4

export const TYPE_ITEM_MATCH = 4
export const TYPE_ITEM_OTHER = 0.35

export const CATEGORY_ORDER: readonly ItemCategory[] = ['dmg', 'alt', 'util', 'def']
export const CATEGORY_WEIGHT: Readonly<Record<ItemCategory, number>> = { dmg: 2, alt: 1, util: 0.75, def: 0.45 }
export const CATEGORY_OVERRIDE: Readonly<Record<string, ItemCategory>> = {
  'thick-club': 'dmg', metronome: 'dmg', 'rage-candy-bar': 'dmg', 'reaper-cloth': 'dmg', stick: 'dmg', 'razor-fang': 'dmg',
  'binding-band': 'dmg', 'grip-claw': 'dmg', 'full-heal': 'dmg', 'griseous-orb': 'dmg', 'old-amber': 'dmg',
  'shell-bell': 'def', 'focus-sash': 'def', revive: 'def', 'max-revive': 'def', 'focus-band': 'def', eviolite: 'def',
  'guard-spec': 'def', 'shed-shell': 'def',
}
/** Categoria di una statistica (le altre: utilità). */
export const STAT_CATEGORY: Readonly<Partial<Record<StatKey, ItemCategory>>> = {
  damage: 'dmg', physical: 'dmg', special: 'dmg', eliteDamage: 'dmg', statusDamage: 'dmg', critDamage: 'dmg', projectiles: 'dmg', superEffective: 'dmg',
  flinch: 'alt', attackSpeed: 'alt', critChance: 'alt', area: 'alt', projSpeed: 'alt', duration: 'alt', pickupRange: 'alt', statusChance: 'alt', bounces: 'alt', moveSpeed: 'alt',
  maxHp: 'def', armor: 'def', regen: 'def', lifesteal: 'def', healing: 'def', evasion: 'def', thorns: 'def', shieldMax: 'def', overheal: 'def',
}

/** Rarità minima di una cassa gratis (Grido di Rhydon, Altare della sfida, Dominante sconfitto). */
export const FREE_CHEST_MIN_RARITY = 1
/** Poké Ball maledetta: rarità minima 2 con probabilità min(80%, 40% × (1 + fortuna / 100)), altrimenti 1. */
export const CURSED_BALL_RARITY = { better: 2, worse: 1 } as const
