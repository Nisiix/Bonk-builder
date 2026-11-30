/**
 * Benedizioni (bendiciones) e Altare di Porygon del gioco: numeri letti nei bundle e parafrasati qui (nessun codice
 * del gioco). Il motore le usa in src/engine/blessings.ts.
 *
 * - Ogni benedizione è un mod di statistica nello stesso formato degli strumenti, con il moltiplicatore di rarità
 *   `e` (comune 1, poco comune 1,2, rara 1,45, epica 1,75, leggendaria 2,1): `mul` = 1 + per × e, `add` = per × e.
 * - Una benedizione presa va nel gruppo dei mod temporanei della partita (gli stessi delle maledizioni): un gruppo a
 *   parte, quindi due benedizioni ×1,12 sulla stessa statistica fanno ×1,24 (si sommano), e si moltiplicano con gli
 *   strumenti. Il ricompilatore di Porygon ha un gruppo suo (anche questo a parte).
 * - Un'offerta estrae `offerte` chiavi diverse (senza rimpiazzo); per ciascuna la rarità è il massimo tra la rarità
 *   minima della fonte e il tiro di rarità degli strumenti (fortuna, livello, zona), e la chiave si estrae a caso
 *   tra quelle con rarità minima ≤ quella tirata. Il giocatore ne sceglie `scelte`.
 */
import type { StatKey } from '../src/engine/types'

/** Requisito della build per vedere la benedizione nell'offerta (il gioco controlla le mosse del giocatore). */
export type BlessingNeed = 'physical' | 'special' | 'count' | 'speed'

export interface BlessingDef {
  key: string
  stat: StatKey
  kind: 'mul' | 'add'
  /** Valore per unità di rarità: mul = 1 + per × e, add = per × e. Proiettili: per proiettile. */
  per: number
  /** Rarità minima (indice) per comparire in un'offerta (solo Proiettili: 2, rara). */
  min?: number
  /** Solo con una mossa fisica / speciale / con proiettili (archetipo con «count») / con velocità (archetipo con «speed»). */
  needs?: BlessingNeed
  /** Nome italiano breve (pagina del piano: solo il nome). */
  name: string
}

/** Pool delle benedizioni (gioco, nell'ordine del gioco). */
export const BLESSINGS: readonly BlessingDef[] = [
  { key: 'damage', stat: 'damage', kind: 'mul', per: 0.12, name: 'Danno' },
  { key: 'attackSpeed', stat: 'attackSpeed', kind: 'mul', per: 0.1, name: 'Velocità d\'attacco' },
  { key: 'maxHp', stat: 'maxHp', kind: 'add', per: 20, name: 'PS massimi' },
  { key: 'moveSpeed', stat: 'moveSpeed', kind: 'mul', per: 0.08, name: 'Velocità' },
  { key: 'critChance', stat: 'critChance', kind: 'add', per: 0.06, name: 'Probabilità di brutto colpo' },
  { key: 'area', stat: 'area', kind: 'mul', per: 0.12, name: 'Area' },
  { key: 'xpGain', stat: 'xpGain', kind: 'mul', per: 0.15, name: 'Esperienza' },
  { key: 'regen', stat: 'regen', kind: 'add', per: 0.8, name: 'Rigenerazione' },
  { key: 'armor', stat: 'armor', kind: 'add', per: 8, name: 'Armatura' },
  { key: 'luck', stat: 'luck', kind: 'add', per: 15, name: 'Fortuna' },
  { key: 'duration', stat: 'duration', kind: 'mul', per: 0.2, name: 'Durata' },
  { key: 'statusChance', stat: 'statusChance', kind: 'mul', per: 0.2, name: 'Probabilità di stato' },
  { key: 'critDamage', stat: 'critDamage', kind: 'add', per: 0.2, name: 'Danno del brutto colpo' },
  { key: 'physical', stat: 'physical', kind: 'mul', per: 0.18, needs: 'physical', name: 'Danno fisico' },
  { key: 'special', stat: 'special', kind: 'mul', per: 0.18, needs: 'special', name: 'Danno speciale' },
  { key: 'pickupRange', stat: 'pickupRange', kind: 'add', per: 2, name: 'Raggio di raccolta' },
  { key: 'projSpeed', stat: 'projSpeed', kind: 'mul', per: 0.15, needs: 'speed', name: 'Velocità dei proiettili' },
  { key: 'lifesteal', stat: 'lifesteal', kind: 'add', per: 0.02, name: 'Rubavita' },
  { key: 'eliteDamage', stat: 'eliteDamage', kind: 'mul', per: 0.12, name: 'Danno a élite e boss' },
  { key: 'evasion', stat: 'evasion', kind: 'add', per: 0.03, name: 'Elusione' },
  { key: 'gold', stat: 'gold', kind: 'mul', per: 0.2, name: 'Pokédollari' },
  // Proiettili: +1, oppure +2 se il moltiplicatore di rarità è almeno 2 (cioè leggendaria); dalla rarità rara in su.
  { key: 'projectiles', stat: 'projectiles', kind: 'add', per: 1, min: 2, needs: 'count', name: 'Proiettili' },
]
/** Proiettili: +2 invece di +1 da questo moltiplicatore di rarità in su (gioco). */
export const PROJECTILES_DOUBLE_AT = 2

/** Moltiplicatore di rarità delle benedizioni per indice (gioco: gli stessi valori delle vitamine). */
export const BLESSING_RARITY_MULT: readonly number[] = [1, 1.2, 1.45, 1.75, 2.1]

/** Livello di un altare Unown (gioco): rarità minima, offerte, scelte, carica base (s), ondate in più durante la carica, sigillo (s di zona). */
export interface AltarTier { key: 'comune' | 'raro' | 'epico' | 'dorato'; min: number; offers: number; picks: number; charge: number; waves: number; seal: number }
export const ALTAR_TIERS: readonly AltarTier[] = [
  { key: 'comune', min: 0, offers: 3, picks: 1, charge: 8, waves: 0, seal: 0 },
  { key: 'raro', min: 1, offers: 3, picks: 1, charge: 14, waves: 0, seal: 0 },
  { key: 'epico', min: 2, offers: 3, picks: 1, charge: 22, waves: 4, seal: 0 },
  // l'altare dorato resta sigillato per i primi 90 s della zona
  { key: 'dorato', min: 3, offers: 4, picks: 2, charge: 35, waves: 6, seal: 90 },
]

/** Altari Unown per zona (gioco): mapCount(n, lato) del mapa; partita classica 5, mapa senza fine 3. */
export const ALTARS_CLASSIC = 5
export const ALTARS_ENDLESS = 3
/** Ogni Zahorí (dowsing-machine) aggiunge un altare a ogni zona nuova (gioco: le zone generate quando lo hai già). */
export const DOWSING_ALTARS = 1
/** Altari epici (gioco): con almeno 4 altari, max(1, round(0,15 × A)); rari round(0,3 × A); il resto comuni. */
export const EPIC_FROM = 4
export const EPIC_SHARE = 0.15
export const RARE_SHARE = 0.3
/** Probabilità che il primo altare (epico se ce n'è, se no raro, se no comune) diventi dorato: min(0,3; 0,2 × √(1 + fortuna/100)). */
export const GOLDEN_BASE = 0.2
export const GOLDEN_MAX = 0.3
/** Carica: base × (1 + 0,25 × (min(3, zona) − 1)) / (1 + 0,3 × copie della Llave Secreta). */
export const CHARGE_PER_ZONE = 0.25
export const CHARGE_ZONE_CAP = 3
export const SECRET_KEY_SPEEDUP = 0.3

/** Snorlax (gioco): 2 per zona nella partita classica, 1 sul mapa senza fine. */
export const SNORLAX_CLASSIC = 2
export const SNORLAX_ENDLESS = 1
/** Snorlax dà una benedizione (rarità minima 0, 3 offerte, 1 scelta) con probabilità min(0,85; 0,5 × (1 + fortuna/100)); se no ₽. */
export const SNORLAX_CHANCE = 0.5
export const SNORLAX_CHANCE_MAX = 0.85
/** Pokédollari di Snorlax senza benedizione (gioco): max(30 × zona, metà del prezzo della prossima Poké Ball). */
export const SNORLAX_GOLD_PER_ZONE = 30

/** Dojo Karate (gioco): 1 per zona (e 1 sul mapa senza fine); 3 prove, una per cintura; cintura → rarità. */
export const DOJO_PER_ZONE = 1
export const DOJO_BELT_RARITY: Readonly<Record<number, number>> = { 1: 2, 2: 3, 3: 4 }
/** Prove del dojo: limite di tempo tra 20 e 85 s secondo la prova e la cintura (gioco). */
export const DOJO_TRIAL_SECS: readonly [number, number] = [20, 85]
/** Mapa senza fine: zona del dojo min(4, 1 + floor(tempo / 360)) (gioco). */
export const DOJO_ENDLESS_STAGE_SECS = 360
export const DOJO_ENDLESS_STAGE_MAX = 4

/** Mapa senza fine: dopo l'uso ricompaiono dopo questi secondi (gioco). Porygon non è nella tabella: una volta sola. */
export const ENDLESS_RESPAWN = { altar: 200, snorlax: 240, dojo: 300 } as const

/** Altare di Porygon (ricompilatore): 1 per zona nella partita classica, 1 sul mapa senza fine (gioco). */
export const PORYGON_PER_ZONE = 1
/** Opzioni dell'offerta di Porygon: 3 guadagni diversi, 3 perdite diverse tra quelle con perdita e non tra i guadagni. */
export const PORYGON_OPTIONS = 3

/** Una voce del ricompilatore di Porygon (gioco): guadagno e perdita (assente: mai estratta come perdita). */
export interface PorygonDef {
  stat: StatKey
  gain: { kind: 'mul' | 'add'; v: number }
  loss?: { kind: 'mul' | 'add'; v: number }
  name: string
}
export const PORYGON: readonly PorygonDef[] = [
  { stat: 'damage', gain: { kind: 'mul', v: 1.3 }, loss: { kind: 'mul', v: 0.85 }, name: 'Danno' },
  { stat: 'attackSpeed', gain: { kind: 'mul', v: 1.25 }, loss: { kind: 'mul', v: 0.88 }, name: 'Velocità d\'attacco' },
  { stat: 'maxHp', gain: { kind: 'mul', v: 1.25 }, loss: { kind: 'mul', v: 0.85 }, name: 'PS massimi' },
  { stat: 'moveSpeed', gain: { kind: 'mul', v: 1.2 }, loss: { kind: 'mul', v: 0.9 }, name: 'Velocità' },
  { stat: 'critChance', gain: { kind: 'add', v: 0.15 }, loss: { kind: 'add', v: -0.08 }, name: 'Probabilità di brutto colpo' },
  { stat: 'area', gain: { kind: 'mul', v: 1.3 }, loss: { kind: 'mul', v: 0.85 }, name: 'Area' },
  { stat: 'xpGain', gain: { kind: 'mul', v: 1.4 }, loss: { kind: 'mul', v: 0.8 }, name: 'Esperienza' },
  { stat: 'regen', gain: { kind: 'add', v: 2.5 }, loss: { kind: 'mul', v: 0.6 }, name: 'Rigenerazione' },
  { stat: 'armor', gain: { kind: 'add', v: 20 }, loss: { kind: 'mul', v: 0.75 }, name: 'Armatura' },
  { stat: 'duration', gain: { kind: 'mul', v: 1.4 }, loss: { kind: 'mul', v: 0.8 }, name: 'Durata' },
  { stat: 'statusChance', gain: { kind: 'mul', v: 1.4 }, loss: { kind: 'mul', v: 0.8 }, name: 'Probabilità di stato' },
  { stat: 'luck', gain: { kind: 'add', v: 40 }, name: 'Fortuna' },
]

/**
 * Frammento di cometa (solo senza fine): un altare di livello 4 che compare la prima volta a 150 s, poi ogni 100–140 s
 * (in media 120); carica 10 s, rarità minima 1, 3 offerte, 1 scelta.
 */
export const COMET = { first: 150, every: 120, charge: 10, min: 1, offers: 3, picks: 1 } as const
/**
 * Aura del Dominante: a ogni Dominante sconfitto (tempi del direttore, data/director-events.ts) una benedizione a
 * rarità minima 1 (3 offerte, 1 scelta), più una cassa gratis e monete.
 */
export const TOTEM_BLESSING = { min: 1, offers: 3, picks: 1 } as const

/** Fonti di benedizioni che il motore non modella (non valgono 0: sono «non valutate»). */
export const BLESSINGS_UNMODELED: readonly string[] = [
  'benedizioni: Dominante sempre sconfitto (cassa gratis e monete del Dominante non valutate); nello Speedrun solo se la zona dura fino al suo arrivo',
  'Pokédollari di Snorlax quando non dà la benedizione valutati solo nello Speedrun (prezzo della Poké Ball senza fortuna né Pepite)',
]
