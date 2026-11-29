/**
 * Elementi della mappa con un premio e un costo (oltre a benedizioni e Porygon, in data/blessings.ts), dai bundle del
 * gioco (build mx0co102, v0.10.42). Solo numeri con parole nostre, mai codice del gioco; descrizioni complete in
 * data/map-guide.ts. Tutti i costi «permanenti» sono mod del gruppo dei mod temporanei della partita (lo stesso delle
 * benedizioni): nel gruppo i mul ≥ 1 si sommano, quelli < 1 si moltiplicano.
 */
import type { Mod } from '../src/engine/types'

/** Quanti per zona nella partita classica e nella mappa senza fine; `scaled`: × (0,5 + 0,5 × area della mappa). */
export interface MapCount { classic: number; endless: number; scaled?: boolean; /** Senza fine: ricompare dopo questi secondi dall'uso. */ respawn?: number }

/** Ditto: copia uno strumento posseduto che non è al massimo di copie. 1 per zona; senza fine 2, ricompare dopo 150 s. */
export const DITTO: MapCount = { classic: 1, endless: 2, respawn: 150 }

/** Altare di Gengar (solo partita classica, 1 per zona): +20% difficoltà, +25% esperienza e +25% Pokédollari, cumulabile. */
export const GENGAR: MapCount & { mods: Mod[] } = {
  classic: 1, endless: 0,
  mods: [{ stat: 'difficulty', mul: 1.2 }, { stat: 'xpGain', mul: 1.25 }, { stat: 'gold', mul: 1.25 }],
}

/** Altare maledetto (1 per zona, anche senza fine): uno strumento raro o migliore; +15% nemici e +10% difficoltà. */
export const CURSED_ALTAR: MapCount & { mods: Mod[]; itemMinRarity: number } = {
  classic: 1, endless: 1,
  mods: [{ stat: 'enemyAmount', mul: 1.15 }, { stat: 'difficulty', mul: 1.1 }], itemMinRarity: 2,
}

/**
 * Poké Ball maledetta (2 per zona, 1 senza fine, con l'area della mappa): uno strumento gratis (esito migliore con
 * probabilità min(80%, 40% × moltiplicatore di fortuna)); +5% difficoltà e un'imboscata di 4 + 2 × zona fantasmi (1 élite).
 */
export const CURSED_BALL: MapCount & { mods: Mod[]; betterChance: number; betterMax: number; ambush: { base: number; perZone: number; elites: number } } = {
  classic: 2, endless: 1, scaled: true,
  mods: [{ stat: 'difficulty', mul: 1.05 }], betterChance: 0.4, betterMax: 0.8, ambush: { base: 4, perZone: 2, elites: 1 },
}

/** Rovine del Fossile (1 per zona, anche senza fine): un fossile a scelta; PS massimi per il resto della partita. */
export const FOSSILS = {
  /** Helix: scegli tra 2 strumenti epici o migliori; −15% PS massimi. */
  helix: { maxHp: 0.85, items: 2, minRarity: 3 },
  /** Domo: una benedizione ancestrale (offerta di 3, rarità minima leggendaria, ×1,5); −20% PS massimi. */
  dome: { maxHp: 0.8, min: 4, offers: 3, picks: 1, mult: 1.5 },
  /** Ambra Antica: Aerodactyl combatte con te per il resto della partita; −25% PS massimi. */
  amber: { maxHp: 0.75 },
} as const
export const FOSSIL_COUNT: MapCount = { classic: 1, endless: 1 }
export type FossilKey = keyof typeof FOSSILS

/** Altare della sfida (2 per zona con l'area, 1 senza fine che ricompare dopo 240 s): Mega Ball e Incenso; 8 + 3 × zona nemici (1 + ⌊zona/2⌋ élite). */
export const CHALLENGE_ALTAR: MapCount & { enemies: { base: number; perZone: number } } = {
  classic: 2, endless: 1, scaled: true, respawn: 240, enemies: { base: 8, perZone: 3 },
}

/** Grido di Rhydon (solo classica, fino a 3 per zona): per grido +1 Mega Ball; guardiano +30% PS e +12% danni. */
export const RHYDON = { maxRoars: 3, perRoar: { balls: 1, hp: 0.3, dmg: 0.12 } } as const

/** Gabbia (solo classica, 2 per zona con l'area): +50% dell'esperienza per il livello dopo, per 20 + 10 × zona ₽. */
export const CAGE: MapCount & { xpShare: number; cost: { base: number; perZone: number } } = {
  classic: 2, endless: 0, scaled: true, xpShare: 0.5, cost: { base: 20, perZone: 10 },
}
