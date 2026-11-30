/**
 * Stima dell'economia di una partita classica con la build (numeri del gioco dai bundle, parafrasati):
 * - oro: ogni baja aggiunge 0,2 × Pokédollari × peso del nemico (le monete cadono a unità intere);
 * - Poké Ball del mapa: prezzo = round(18 × q(comprate) × (1 − min(0,25, fortuna / 400)) × (1 − min(0,4, 0,08 ×
 *   Pepita Grande)) × Reliquie), con q(n) = (1,22^n + t(n) / 30) × 1,12^max(0, n − 12) e t(n) = 35 n, +300 (n − 10)
 *   oltre 10, +550 (n − 20) oltre 20, +1200 (n − 30) oltre 30, +2400 (n − 30) oltre 40, +4500 (n − 30) oltre 50;
 *   il conteggio delle comprate vale per tutta la partita. Ogni zona ha 14 Poké Ball da comprare (+2 per Zahorí
 *   dalla zona dopo), 3 Super Ball gratis, e la prima élite della zona ne lascia una gratis; ogni Poké Ball dà
 *   UNO strumento (quella comprata fa scegliere tra 3);
 * - esperienza: ogni nemico ne dà (1 + BST / 300) × (1 + (v − 1) × 0,35) × peso (élite × 6, jefes × 60), poi ×
 *   esperienza della build × difficoltà (1 + 0,15 × livello); per salire dal livello L servono
 *   round(8 + 5,5 L + L^1,8).
 * Si usa la simulazione dei KO (si resta in ogni zona fino allo sciame finale). Il numero di casse e di Super Ball
 * gratis segue l'area del mapa come nel gioco (mapCount). Non contati (stima prudente): rocce d'oro, eventi,
 * negozio di Meowth, caramelle di Alfa ed eventi.
 * Modalità senza fine (gioco): per salire dal livello L serve l'esperienza della partita classica × 1,008^(L − 60)
 * oltre il livello 60.
 */
import { difficultyOf, guardianSeconds, endlessTable, pressureTable, simulateEndless, simulateKos, CLASSIC_ZONES, DEFAULT_TIER } from './pressure'
import type { PressureInput } from './pressure'
import { ENDGAME_LEVEL } from './stats'
import { ECONOMY_PREFIX, NEUTRAL_PREFIX } from './effects'
import type { Build, GameData, StatBlock } from './types'

export const GOLD_PER_KILL = 0.2
export const CHEST_BASE = 18
export const CHESTS_PER_ZONE = 14
export const FREE_CHESTS_PER_ZONE = 3
/** Poké Ball gratis della prima élite di ogni zona. */
export const ELITE_CHESTS_PER_ZONE = 1
export const DOWSING_CHESTS = 2
/** Lato del mapa del gioco quando il mapa non lo dice (MapDef.size). */
export const MAP_SIZE_DEFAULT = 280

/** Quanti oggetti di un tipo ci sono sul mapa (gioco): n × (0,5 + 0,5 × area), con area = (lato / 280)². */
export const mapCount = (n: number, size: number = MAP_SIZE_DEFAULT): number => Math.round(n * (0.5 + 0.5 * (size / MAP_SIZE_DEFAULT) ** 2))
/** Lato del mapa `key` (MAP_SIZE_DEFAULT se manca). */
export const mapSize = (data: GameData, key: string | undefined): number => data.maps?.find(m => m.key === key)?.size ?? MAP_SIZE_DEFAULT

/** Stato a fine zona (dopo il guardiano), cumulato dall'inizio della partita. */
export interface ZoneEconomy {
  /** Zona (0 = prima). */
  zone: number
  /** Secondi dall'inizio della partita: zone giocate più le lotte coi guardiani. */
  endSec: number
  kills: number
  gold: number
  /** Poké Ball aperte fin qui: comprate e gratis. */
  bought: number; free: number
  level: number
  /** Livello con KO_LOW_SHARE dell'esperienza: il basso dell'intervallo stimato (meno KO della simulazione). */
  levelLow?: number
}

/**
 * Scelta del motore (intervallo dei livelli): il livello dipende dai KO fatti, e la simulazione conta quelli di chi
 * pulisce ogni ondata. Il basso dell'intervallo è il livello con questa parte dell'esperienza; le fasi della build
 * si scelgono lì (forma, mosse sbloccate, scelte di livello), così valgono anche con meno KO.
 */
export const KO_LOW_SHARE = 0.5

export interface EconomyEstimate {
  /** Pokédollari guadagnati con le bajas. */
  gold: number
  /** Poké Ball comprate con quell'oro e gratis (Super Ball e prima élite). */
  bought: number; free: number
  /** Strumenti (copie) della build. */
  itemsNeeded: number
  /** Livello raggiunto con l'esperienza delle bajas. */
  level: number
  /** La partita della stima finisce viva. */
  completed: boolean
  /** Stato a fine di ogni zona giocata (al più CLASSIC_ZONES; meno se si muore prima del guardiano). */
  zones: ZoneEconomy[]
}

/** Moltiplicatore del prezzo per Poké Ball comprate (gioco). */
export function chestCurve(n: number): number {
  let t = 35 * n
  if (n > 10) t += 300 * (n - 10)
  if (n > 20) t += 550 * (n - 20)
  if (n > 30) t += 1200 * (n - 30)
  if (n > 40) t += 2400 * (n - 30)
  if (n > 50) t += 4500 * (n - 30)
  return (1.22 ** n + t / 30) * 1.12 ** Math.max(0, n - 12)
}

/** Prezzo della Poké Ball numero `n` (da 0) con fortuna, Pepite Grandi e fattore delle Reliquie. */
export function chestCost(n: number, luck: number, nuggets: number, relicMul = 1): number {
  return Math.round(CHEST_BASE * chestCurve(n) * (1 - Math.min(0.25, Math.max(0, luck) / 400)) * (1 - Math.min(0.4, 0.08 * nuggets)) * relicMul)
}

/** Poké Ball comprabili con `gold` (al più `available`). */
export function chestsAffordable(gold: number, luck: number, nuggets: number, relicMul: number, available: number): number {
  return chestsAffordableFrom(0, gold, luck, nuggets, relicMul, available).count
}

/** Velocità del giocatore (gioco): unità al secondo × statistica di velocità. */
export const PLAYER_SPEED = 6.3
/** Margine del mapa (gioco): l'altare del guardiano e le casse stanno entro lato / 2 − ALTAR_EDGE dal centro. */
export const ALTAR_EDGE = 17
/** Casse e Super Ball sul mapa (gioco): a caso tra CHEST_INNER unità dal centro e il raggio dell'altare. */
export const CHEST_INNER = 14
/**
 * Giro più corto fra n punti a caso in un'area A: circa BHH_K × √(n × A) (costante di Beardwood–Halton–Hammersley,
 * matematica). Scelta del motore: le casse di una zona si raggiungono in proporzione al tempo passato nella zona,
 * tutte dopo il tempo di quel giro (aprirle costa solo il tragitto).
 */
export const BHH_K = 0.7124
export function sweepSeconds(size: number, n: number, moveSpeed: number): number {
  const r = Math.max(CHEST_INNER, size / 2 - ALTAR_EDGE)
  const area = Math.PI * (r * r - CHEST_INNER * CHEST_INNER)
  return BHH_K * Math.sqrt(Math.max(1, n) * area) / (PLAYER_SPEED * Math.max(0.1, moveSpeed))
}
/**
 * Fermate fisse di una zona oltre alle casse (gioco): altari Unown (mapCount(5) + 1 per Zahorí dalla zona 2),
 * 2 Snorlax, il Dojo e Porygon.
 */
export const zoneStops = (size: number, zone: number, dowsing: number): number => mapCount(5, size) + (zone > 0 ? dowsing : 0) + 4
/**
 * Scelta del motore: parte delle fermate di un tratto raggiungibile a piedi in `secs` s (il giro di tutte le
 * `points` fermate a velocità `moveSpeed`): 1 se il giro ci sta, altrimenti in proporzione. È così che la velocità
 * conta in KO e Sopravvivenza (lo Speedrun ha il suo piano dei tempi).
 */
export function reachShare(size: number, points: number, moveSpeed: number, secs: number): number {
  if (!(points > 0)) return 1
  const tour = sweepSeconds(size, points, moveSpeed)
  return tour > 0 ? Math.min(1, Math.max(0, secs) / tour) : 1
}

/** Modalità senza fine (gioco): esperienza per livello × ENDLESS_XP_GROWTH^(L − ENDLESS_XP_FROM) oltre ENDLESS_XP_FROM. */
export const ENDLESS_XP_GROWTH = 1.008
export const ENDLESS_XP_FROM = 60

/** Esperienza per salire dal livello `L` (gioco); `endless`: modalità senza fine. */
export const xpToNext = (L: number, endless = false): number =>
  Math.round((8 + 5.5 * L + L ** 1.8) * (endless ? ENDLESS_XP_GROWTH ** Math.max(0, L - ENDLESS_XP_FROM) : 1))

/** Livello raggiunto da 1 con `xp` punti (`endless`: modalità senza fine). */
export function levelFromXp(xp: number, endless = false): number {
  let L = 1, left = xp
  while (L < 500 && left >= xpToNext(L, endless)) { left -= xpToNext(L, endless); L++ }
  return L
}

/**
 * Una zona della partita giocata con una build: secondi (zona e lotta col guardiano), bajas, oro ed esperienza
 * (già × esperienza della build × difficoltà) della zona, e i parametri della build per i prezzi delle Poké Ball.
 */
export interface ZonePart {
  zone: number; secs: number; kills: number; gold: number; xp: number
  luck: number; nuggets: number; clover: number; dowsing: number
  /** Poké Ball da comprare e Super Ball gratis della zona (con l'area del mapa); assenti = CHESTS_PER_ZONE e FREE_CHESTS_PER_ZONE. */
  chests?: number; freeChests?: number
}

/** Zone giocate con la build (fino al terzo guardiano) e totali, anche della zona in cui si muore. */
export interface EconomyParts { parts: ZonePart[]; kills: number; gold: number; xp: number; completed: boolean }

/** Parametri della build e del mapa per i prezzi e il numero delle Poké Ball (vedi ZonePart). */
export function chestParams(build: Build, data: GameData, s: StatBlock): Omit<ZonePart, 'zone' | 'secs' | 'kills' | 'gold' | 'xp'> {
  const size = mapSize(data, build.map)
  return {
    luck: s.luck, nuggets: build.items['big-nugget'] ?? 0, dowsing: Math.max(0, build.items['dowsing-machine'] ?? 0),
    clover: build.relics.includes('u-clover') ? 1 - (data.relics.find(r => r.key === 'u-clover')?.params.chest ?? 0) : 1,
    chests: mapCount(CHESTS_PER_ZONE, size), freeChests: mapCount(FREE_CHESTS_PER_ZONE, size),
  }
}

/** Simulazione dei KO con la build, zona per zona (null senza mappa o tabella). */
export function economyParts(build: Build, data: GameData, input: PressureInput, s: StatBlock): EconomyParts | null {
  if (!build.map) return null
  const tab = pressureTable(data, build.map, build.difficulty ?? DEFAULT_TIER)
  if (!tab) return null
  // solo le 3 zone (fino al terzo guardiano): oltre, nel santuario e nella Prórroga, la build è già fatta
  let kills = 0, xp = 0, guardians = 0, k0 = 0, x0 = 0
  const goldMul = GOLD_PER_KILL * Math.max(0, s.gold)
  const xpMul = Math.max(0, s.xpGain) * tab.diff.xpMult
  const params = chestParams(build, data, s)
  const size = mapSize(data, build.map)
  const parts: ZonePart[] = []
  const res = simulateKos(data, tab, {
    ...input,
    onKills: (k, each, boss) => { if (guardians >= CLASSIC_ZONES) return; kills += boss ? 0 : k; xp += k * each; if (boss) guardians++ },
    onZone: (z, secs) => {
      const g = tab.guardians?.[z]
      const fight = g ? guardianSeconds(data, tab, g, secs, input) : 0
      // casse e Super Ball raggiungibili a piedi nel tempo della zona, insieme alle altre fermate (reachShare)
      const chests = params.chests ?? CHESTS_PER_ZONE, free = params.freeChests ?? FREE_CHESTS_PER_ZONE
      const share = reachShare(size, chests + free + zoneStops(size, z, params.dowsing), s.moveSpeed, secs)
      parts.push({ zone: z, secs: secs + (Number.isFinite(fight) ? fight : 0), kills: kills - k0, gold: (kills - k0) * goldMul, xp: (xp - x0) * xpMul, ...params, chests: chests * share, freeChests: free * share })
      k0 = kills; x0 = xp
    },
  })
  return { parts, kills, gold: kills * goldMul, xp: xp * xpMul, completed: res.completed }
}

/**
 * Livello raggiunto nella modalità senza fine con la build (null senza mappa o tabella): esperienza di tutti i
 * nemici sconfitti fino alla morte o all'orizzonte della simulazione, × esperienza della build (modalità sempre a
 * Normale), con la curva della modalità. Boss e leggendari della modalità non contati.
 */
export function endlessLevel(build: Build, data: GameData, input: PressureInput, s: StatBlock): { level: number; survivedSec: number } | null {
  if (!build.map) return null
  const tab = endlessTable(data, build.map)
  if (!tab) return null
  let xp = 0
  const res = simulateEndless(tab, { ...input, onKills: (k, each) => { xp += k * each } })
  const mult = Math.max(0, s.xpGain) * (difficultyOf(data, DEFAULT_TIER)?.xpMult ?? 1)
  return { level: levelFromXp(xp * mult, true), survivedSec: res.survivedSec }
}

/**
 * Stato a fine di ogni zona da zone giocate anche con build diverse (una per zona, in ordine). Le Poké Ball di una
 * zona si comprano solo in quella zona (14, più 2 per Zahorí dalla zona dopo), con l'oro avanzato e quello della
 * zona; il prezzo sale con tutte quelle comprate nella partita.
 */
export function foldZones(parts: ZonePart[]): ZoneEconomy[] {
  let t = 0, kills = 0, gold = 0, xp = 0, bought = 0, spent = 0, free = 0
  return parts.map(p => {
    t += p.secs; kills += p.kills; gold += p.gold; xp += p.xp
    const here = (p.chests ?? CHESTS_PER_ZONE) + (p.zone > 0 ? DOWSING_CHESTS * p.dowsing : 0)
    const n = chestsAffordableFrom(bought, gold - spent, p.luck, p.nuggets, p.clover, here)
    spent += n.spent; bought += n.count; free += (p.freeChests ?? FREE_CHESTS_PER_ZONE) + ELITE_CHESTS_PER_ZONE
    return { zone: p.zone, endSec: t, kills, gold, bought, free, level: levelFromXp(xp), levelLow: levelFromXp(xp * KO_LOW_SHARE) }
  })
}

/** Stima dell'economia della partita classica della build (null senza mappa o tabella), zona per zona (foldZones). */
export function economyEstimate(build: Build, data: GameData, input: PressureInput, s: StatBlock): EconomyEstimate | null {
  const e = economyParts(build, data, input, s)
  if (!e) return null
  const zones = foldZones(e.parts)
  const last = zones[zones.length - 1]
  // morte prima di un guardiano: l'oro della zona incompleta conta, e le sue Poké Ball gratis si aprono
  const reached = Math.min(CLASSIC_ZONES, zones.length + (e.completed || e.kills <= (last?.kills ?? 0) ? 0 : 1))
  const perZone = mapCount(FREE_CHESTS_PER_ZONE, mapSize(data, build.map)) + ELITE_CHESTS_PER_ZONE
  return {
    gold: e.gold, bought: last?.bought ?? 0, free: reached * perZone,
    itemsNeeded: Object.values(build.items).reduce((a, c) => a + Math.max(0, c), 0),
    level: levelFromXp(e.xp), completed: e.completed, zones,
  }
}

/** Poké Ball comprabili dopo averne comprate `already`, con `gold` (al più `available`), e oro speso. */
export function chestsAffordableFrom(already: number, gold: number, luck: number, nuggets: number, relicMul: number, available: number): { count: number; spent: number } {
  let n = 0, spent = 0
  while (n < available) {
    const c = chestCost(already + n, luck, nuggets, relicMul)
    if (spent + c > gold) break
    spent += c; n++
  }
  return { count: n, spent }
}

/** Avvisi dell'economia per il piano (italiano), per una build al livello `buildLevel`; vuoto se la partita stimata basta. */
export function economyWarnings(e: EconomyEstimate, buildLevel: number = ENDGAME_LEVEL): string[] {
  const out: string[] = []
  const balls = e.bought + e.free
  if (e.itemsNeeded > balls) out.push(`La build ha ${e.itemsNeeded} strumenti, ma la partita stimata apre circa ${balls} Poké Ball (${e.bought} comprate, ${e.free} gratis): mancano strumenti, servono oro, fortuna o altre fonti (negozio, eventi).`)
  if (e.level < buildLevel) out.push(`Livello stimato a fine partita ${e.level}, sotto il ${buildLevel} usato per la build: meno scelte di livello e meno crescita.`)
  return out
}

/** Motivo senza il nome della categoria («economia: …», «nessun effetto in combattimento: …»), già nel titolo del riquadro. */
export function categoryDetail(reason: string): string {
  for (const p of [ECONOMY_PREFIX, NEUTRAL_PREFIX]) {
    if (!reason.startsWith(p)) continue
    const rest = reason.slice(p.length).trim()
    if (rest.startsWith(':')) return rest.slice(1).trim()
    if (rest.startsWith('(') && rest.endsWith(')')) return rest.slice(1, -1).trim()
    return rest
  }
  return reason
}

/**
 * Righe delle categorie neutra e di economia per la UI: «nome (dettagli)», una per sorgente, senza ripetere la
 * categoria (è nel titolo). `name` traduce la sorgente (chiave) nel nome mostrato.
 */
export function categoryLines(entries: { source: string; reason: string }[], name: (source: string) => string): string[] {
  const by = new Map<string, string[]>()
  for (const u of entries) {
    const list = by.get(u.source) ?? []
    const d = categoryDetail(u.reason)
    if (d && !list.includes(d)) list.push(d)
    by.set(u.source, list)
  }
  return [...by].map(([src, ds]) => (ds.length ? `${name(src)} (${ds.join('; ')})` : name(src)))
}

/** Righe della scheda per la stima dell'economia (italiano). */
export function economyRows(e: EconomyEstimate): { label: string; value: string }[] {
  return [
    { label: 'Poké Ball aperte (stima)', value: `${e.bought + e.free} (${e.bought} comprate con ${Math.round(e.gold).toLocaleString('it-IT')} ₽, ${e.free} gratis) per ${e.itemsNeeded} strumenti` },
    { label: 'Livello raggiunto (stima)', value: `${e.level} (raccogliendo tutta l'esperienza dei nemici sconfitti)` },
  ]
}
