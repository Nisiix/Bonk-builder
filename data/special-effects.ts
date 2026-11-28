import type { SpecialEffect } from '../src/engine/effects'
import type { PkType } from '../src/engine/types'

/**
 * Valore da verificare con la descrizione dello strumento dopo l'estrazione.
 * Bonus di danno (somma a `damage`) per copia di Rage Candy Bar con PS al 40%: valore PROVVISORIO.
 */
export const RAGE_CANDY_BAR_DAMAGE_PER_COPY = 0.25

/** PS assunti per gli effetti "PS bassi" (obiettivo Danno massimo). */
export const LOW_HP_ASSUMED_FRACTION = 0.4

export const THICK_CLUB_MAX_FACTOR = 1.5

export const TORRENT_SHELL_SHIELD_FRACTION = 0.08 // ogni 8 s

/**
 * Strumenti di tipo: "×1,4 daño de movimientos tipo X (los bonos de tipo se suman entre sí)".
 * Il ×1,4 non è nei mods estratti (che portano solo il +3% di danno a tutte le mosse): qui si somma
 * +0,4 per copia al moltiplicatore del tipo. La probabilità di stato in più non è modellata.
 */
export const TYPE_ITEM_BOOST_PER_COPY = 0.4

export const TYPE_ITEMS: Record<string, PkType> = {
  'charcoal': 'fire', 'mystic-water': 'water', 'miracle-seed': 'grass', 'magnet': 'electric',
  'never-melt-ice': 'ice', 'black-belt': 'fighting', 'poison-barb': 'poison', 'soft-sand': 'ground',
  'sharp-beak': 'flying', 'twisted-spoon': 'psychic', 'silver-powder': 'bug', 'hard-stone': 'rock',
  'spell-tag': 'ghost', 'dragon-fang': 'dragon', 'black-glasses': 'dark', 'metal-coat': 'steel',
  'silk-scarf': 'normal', 'fairy-feather': 'fairy',
}

const typeItemEffects: SpecialEffect[] = Object.entries(TYPE_ITEMS).map(([key, type]) => ({
  key,
  typeBoost: ({ copies }) => ({ [type]: TYPE_ITEM_BOOST_PER_COPY * copies }),
}))

export const specialEffects: SpecialEffect[] = [
  ...typeItemEffects,
  {
    // ×1.01 al danno fisico ogni 2 di armatura, massimo ×1.5 per copia (le copie si moltiplicano).
    key: 'thick-club',
    evaluate: ({ stats, copies }) => {
      const perCopy = Math.min(THICK_CLUB_MAX_FACTOR, 1 + 0.01 * Math.floor(stats.armor / 2))
      return { physical: stats.physical * (perCopy ** copies - 1) }
    },
  },
  {
    key: 'rage-candy-bar',
    // RAGE_CANDY_BAR_DAMAGE_PER_COPY è provvisorio: il guadagno si mostra come "(stima)".
    estimated: true,
    inapplicable: ctx => (ctx.objective === 'damage' ? undefined : 'dipende dai PS bassi: valutato solo per Danno massimo'),
    // PS assunti al 40% (LOW_HP_ASSUMED_FRACTION).
    evaluate: ({ copies }) => ({ damage: RAGE_CANDY_BAR_DAMAGE_PER_COPY * copies }),
  },
  {
    // Passiva con tick: scudo pari all'8% dei PS massimi ogni 8 s.
    key: 'torrent-shell',
    evaluate: ({ stats }) => ({ shieldMax: TORRENT_SHELL_SHIELD_FRACTION * stats.maxHp }),
  },
]
