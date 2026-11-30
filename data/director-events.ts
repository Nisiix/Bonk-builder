/**
 * Eventi del direttore che contano per gli effetti «per Alfa, Dominante, Invocatore o jefe sconfitto» (Corona
 * dell'Alfa, carica della Ultimate). Numeri letti dai bundle del gioco v0.10.42, riscritti con parole nostre.
 *
 * Partita classica, secondi dall'inizio della zona (zone da 600 s):
 * - Alfa a 150, 330 e 480 s;
 * - Dominante (totem) a 290 s nella zona 1, a 255 s nelle altre, poi a 420 s, e a 510 s dalla difficoltà Incubo;
 * - Invocatore a 360 s;
 * - gli eventi che non sono carte né eventi speciali arrivano prima con la difficoltà: 0, 15, 30 s (al più fino a 60 s).
 * Modalità senza fine (sempre Normale): Alfa ogni 150 s (il primo a 150 s), Dominante ogni 200–220 s (il primo a
 * 290 s), Invocatore ogni 340–380 s (il primo a 380 s).
 */
export const CLASSIC_EVENT_TIMES = {
  alpha: [150, 330, 480],
  /** Dominanti nelle zone dopo la prima (la prima: 290 al posto di 255). */
  totem: [255, 420],
  totemZone1: 290,
  /** Dominante in più dalla difficoltà indicata (tier). */
  totemLate: { at: 510, fromTier: 2 },
  summoner: [360],
} as const
/** Anticipo degli eventi per difficoltà (tier 0, 1, 2). */
export const EVENTS_EARLY = [0, 15, 30] as const
export const EVENTS_EARLY_MIN = 60

/** Senza fine: primo evento e intervallo medio (s). */
export const ENDLESS_EVENTS = {
  alpha: { first: 150, every: 150 },
  totem: { first: 290, every: 210 },
  summoner: { first: 380, every: 360 },
} as const

/** Secondi di una zona classica (anche: tratto su cui il motore fa la media nella modalità senza fine). */
export const ZONE_SECONDS = 600
