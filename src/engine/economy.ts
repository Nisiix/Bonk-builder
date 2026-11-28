/**
 * Stima dell'economia di una partita classica con la build (numeri del gioco dai bundle, parafrasati):
 * - oro: ogni baja aggiunge 0,2 × Pokédólares × peso del nemico (le monete cadono a unità intere);
 * - Poké Ball del mapa: prezzo = round(18 × q(comprate) × (1 − min(0,25, fortuna / 400)) × (1 − min(0,4, 0,08 ×
 *   Pepita Grande)) × Reliquie), con q(n) = (1,22^n + t(n) / 30) × 1,12^max(0, n − 12) e t(n) = 35 n, +300 (n − 10)
 *   oltre 10, +550 (n − 20) oltre 20, +1200 (n − 30) oltre 30, +2400 (n − 30) oltre 40, +4500 (n − 30) oltre 50;
 *   il conteggio delle comprate vale per tutta la partita. Ogni zona ha 14 Poké Ball da comprare (+2 per Zahorí
 *   dalla zona dopo), 3 Super Ball gratis, e la prima élite della zona ne lascia una gratis; ogni Poké Ball dà
 *   UNO strumento (quella comprata fa scegliere tra 3);
 * - esperienza: ogni nemico ne dà (1 + BST / 300) × (1 + (v − 1) × 0,35) × peso (élite × 6, jefes × 60), poi ×
 *   esperienza della build × difficoltà (1 + 0,15 × livello); per salire dal livello L servono
 *   round(8 + 5,5 L + L^1,8).
 * Si usa la simulazione dei KO (si resta in ogni zona fino allo sciame finale). Non contati (stima prudente):
 * rocce d'oro, eventi, negozio di Meowth, caramelle di Alfa ed eventi, e la grandezza del mapa (il gioco scala
 * il numero di Poké Ball con l'area del mapa: qui area 1).
 */
import { pressureTable, simulateKos, CLASSIC_ZONES, DEFAULT_TIER } from './pressure'
import type { PressureInput } from './pressure'
import { ENDGAME_LEVEL } from './stats'
import type { Build, GameData, StatBlock } from './types'

export const GOLD_PER_KILL = 0.2
export const CHEST_BASE = 18
export const CHESTS_PER_ZONE = 14
export const FREE_CHESTS_PER_ZONE = 3
/** Poké Ball gratis della prima élite di ogni zona. */
export const ELITE_CHESTS_PER_ZONE = 1
export const DOWSING_CHESTS = 2

export interface EconomyEstimate {
  /** Pokédólares guadagnati con le bajas. */
  gold: number
  /** Poké Ball comprate con quell'oro e gratis (Super Ball e prima élite). */
  bought: number; free: number
  /** Strumenti (copie) della build. */
  itemsNeeded: number
  /** Livello raggiunto con l'esperienza delle bajas. */
  level: number
  /** La partita della stima finisce viva. */
  completed: boolean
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
  let n = 0, spent = 0
  while (n < available) {
    const c = chestCost(n, luck, nuggets, relicMul)
    if (spent + c > gold) break
    spent += c; n++
  }
  return n
}

/** Esperienza per salire dal livello `L` (gioco). */
export const xpToNext = (L: number): number => Math.round(8 + 5.5 * L + L ** 1.8)

/** Livello raggiunto da 1 con `xp` punti. */
export function levelFromXp(xp: number): number {
  let L = 1, left = xp
  while (L < 500 && left >= xpToNext(L)) { left -= xpToNext(L); L++ }
  return L
}

/** Stima dell'economia della partita classica della build (null senza mappa o tabella). */
export function economyEstimate(build: Build, data: GameData, input: PressureInput, s: StatBlock): EconomyEstimate | null {
  if (!build.map) return null
  const tab = pressureTable(data, build.map, build.difficulty ?? DEFAULT_TIER)
  if (!tab) return null
  // solo le 3 zone (fino al terzo guardiano): oltre, nel santuario e nella Prórroga, la build è già fatta
  let kills = 0, xp = 0, guardians = 0
  const res = simulateKos(data, tab, {
    ...input,
    onKills: (k, each, boss) => { if (guardians >= CLASSIC_ZONES) return; kills += boss ? 0 : k; xp += k * each; if (boss) guardians++ },
  })
  const gold = kills * GOLD_PER_KILL * Math.max(0, s.gold)
  const totalXp = xp * Math.max(0, s.xpGain) * tab.diff.xpMult
  const dowsing = Math.max(0, build.items['dowsing-machine'] ?? 0)
  const available = CLASSIC_ZONES * CHESTS_PER_ZONE + DOWSING_CHESTS * dowsing * (CLASSIC_ZONES - 1)
  const clover = build.relics.includes('u-clover') ? 1 - (data.relics.find(r => r.key === 'u-clover')?.params.chest ?? 0) : 1
  const bought = chestsAffordable(gold, s.luck, build.items['big-nugget'] ?? 0, clover, available)
  return {
    gold, bought, free: CLASSIC_ZONES * (FREE_CHESTS_PER_ZONE + ELITE_CHESTS_PER_ZONE),
    itemsNeeded: Object.values(build.items).reduce((a, c) => a + Math.max(0, c), 0),
    level: levelFromXp(totalXp), completed: res.completed,
  }
}

/** Avvisi dell'economia per il piano (italiano); vuoto se la partita stimata basta. */
export function economyWarnings(e: EconomyEstimate): string[] {
  const out: string[] = []
  const balls = e.bought + e.free
  if (e.itemsNeeded > balls) out.push(`La build ha ${e.itemsNeeded} strumenti, ma la partita stimata apre circa ${balls} Poké Ball (${e.bought} comprate, ${e.free} gratis): mancano strumenti, servono oro, fortuna o altre fonti (negozio, eventi).`)
  if (e.level < ENDGAME_LEVEL) out.push(`Livello stimato a fine partita ${e.level}, sotto il ${ENDGAME_LEVEL} usato per la build: meno scelte di livello e meno crescita.`)
  return out
}

/**
 * Righe delle categorie neutra e di economia per la UI: «nome (motivo)», senza doppioni. `name` traduce la
 * sorgente (chiave) nel nome mostrato.
 */
export function categoryLines(entries: { source: string; reason: string }[], name: (source: string) => string): string[] {
  const out: string[] = []
  for (const u of entries) {
    const line = `${name(u.source)} (${u.reason})`
    if (!out.includes(line)) out.push(line)
  }
  return out
}

/** Righe della scheda per la stima dell'economia (italiano). */
export function economyRows(e: EconomyEstimate): { label: string; value: string }[] {
  return [
    { label: 'Poké Ball aperte (stima)', value: `${e.bought + e.free} (${e.bought} comprate con ${Math.round(e.gold).toLocaleString('it-IT')} ₽, ${e.free} gratis) per ${e.itemsNeeded} strumenti` },
    { label: 'Livello raggiunto (stima)', value: `${e.level} (raccogliendo tutta l'esperienza delle bajas)` },
  ]
}
