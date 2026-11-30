/**
 * Effetti degli elementi della mappa scelti (Build.mapPicks, data/map-elements.ts) sulla build: mod del gruppo dei mod
 * temporanei (Gengar, altare maledetto, Poké Ball maledette, PS massimi del fossile), le copie di Ditto negli strumenti
 * e la benedizione del Fossile Domo. La scelta è in mapchoices.ts.
 */
import { ZONE_SECONDS } from '../../data/director-events'
import { AMBER_ALLY, CURSED_ALTAR, CURSED_BALL, FOSSILS, GENGAR, POWER_ALTAR, RHYDON } from '../../data/map-elements'
import type { BlessingZone, Build, GameData, Mod } from './types'
import type { PressureInput } from './pressure'

/** Prefisso delle sorgenti degli elementi della mappa (contributi e categorie). */
export const MAP_SOURCE = 'mappa:'

/** Mul ripetuto `n` volte nel gruppo dei mod temporanei: i mul ≥ 1 si sommano (1 + n(m − 1)), quelli < 1 si moltiplicano. */
export const repeatMod = (m: Mod, n: number): Mod => (m.mul === undefined ? { stat: m.stat, add: (m.add ?? 0) * n } : { stat: m.stat, mul: m.mul >= 1 ? 1 + n * (m.mul - 1) : m.mul ** n })

/** Mod degli elementi della mappa, per elemento (tutti i tratti insieme). */
export function mapModsOf(picks: Build['mapPicks']): { key: string; mods: Mod[] }[] {
  if (!picks?.length) return []
  let gengar = 0, altar = 0, balls = 0
  const fossils: Record<string, number> = {}
  for (const z of picks) {
    gengar += Math.max(0, z.gengar ?? 0); altar += Math.max(0, z.cursedAltar ?? 0); balls += Math.max(0, z.cursedBalls ?? 0)
    if (z.fossil) fossils[z.fossil] = (fossils[z.fossil] ?? 0) + 1
  }
  const out: { key: string; mods: Mod[] }[] = []
  if (gengar > 0) out.push({ key: 'gengar', mods: GENGAR.mods.map(m => repeatMod(m, gengar)) })
  if (altar > 0) out.push({ key: 'altare-maledetto', mods: CURSED_ALTAR.mods.map(m => repeatMod(m, altar)) })
  if (balls > 0) out.push({ key: 'poke-ball-maledetta', mods: CURSED_BALL.mods.map(m => repeatMod(m, balls)) })
  for (const [k, n] of Object.entries(fossils)) {
    const mods = [repeatMod({ stat: 'maxHp', mul: FOSSILS[k as keyof typeof FOSSILS].maxHp }, n)]
    // Ambra: sostegno dell'alleato (primo tipo Roccia), una volta sola
    if (k === 'amber') mods.push({ stat: AMBER_ALLY.support.stat, add: AMBER_ALLY.support.add * (1 + AMBER_ALLY.perBond * AMBER_ALLY.bond) })
    out.push({ key: `fossile-${k}`, mods })
  }
  // Forma Massima: frazione del tempo con la forma × i suoi mod
  const u = powerUptime(picks)
  if (u > 0) out.push({ key: 'altare-potere', mods: POWER_ALTAR.mods.map(m => repeatMod(m, u)) })
  return out
}

/** Benedizioni del Fossile Domo come tratti di benedizioni (stesso gruppo e stesse chiavi). */
export const domeZones = (picks: Build['mapPicks']): BlessingZone[] => (picks ?? []).filter(z => z.dome && Object.keys(z.dome).length).map(z => ({ keys: z.dome! }))

/**
 * Build con le copie di Ditto negli strumenti (solo strumenti già nella build, fino al loro massimo di copie). Senza
 * copie la build stessa. Le copie di Ditto non vengono dalle Poké Ball: non contano per MAX_ITEM_COPIES.
 */
const resolved = new WeakMap<Build, Build>()
export function resolveBuild(build: Build, data: GameData): Build {
  if (!build.mapPicks?.some(z => z.ditto?.length)) return build
  const hit = resolved.get(build)
  if (hit) return hit
  const items = { ...build.items }
  for (const z of build.mapPicks) for (const k of z.ditto ?? []) {
    const max = data.items.find(i => i.key === k)?.max ?? 0
    if ((items[k] ?? 0) > 0 && items[k]! < max) items[k] = items[k]! + 1
  }
  // le copie entrano negli strumenti e lasciano la scelta: la build risolta si risolve in se stessa
  const picks = build.mapPicks.map(z => { const { ditto: _d, ...rest } = z; return rest })
  const out: Build = { ...build, items, mapPicks: picks }
  resolved.set(build, out)
  return out
}

/** Elementi della mappa fino al tratto `zones` (assente = tutti), come campo della build (fasi). */
export function mapPicksUpTo(final: Build, zones?: number): Pick<Build, 'mapPicks'> {
  const mp = final.mapPicks?.slice(0, zones ?? final.mapPicks.length)
  return mp?.length ? { mapPicks: mp } : {}
}

/** Guardiani più forti per le grida di Rhydon (zone della partita classica): campo di PressureInput. */
export function guardianOf(build: Build): Pick<PressureInput, 'guardian'> {
  const picks = build.mapPicks
  if (!picks?.some(z => (z.rhydon ?? 0) > 0)) return {}
  return { guardian: picks.map(z => { const n = Math.max(0, z.rhydon ?? 0); return { hp: 1 + RHYDON.perRoar.hp * n, dmg: 1 + RHYDON.perRoar.dmg * n } }) }
}

/** Frazione del tempo con la Forma Massima: cariche × durata / secondi dei tratti presi (ZONE_SECONDS ciascuno). */
export function powerUptime(picks: Build['mapPicks']): number {
  if (!picks?.length) return 0
  const charges = picks.reduce((a, z) => a + Math.max(0, z.power ?? 0), 0)
  return Math.min(1, charges * POWER_ALTAR.activeSecs / (picks.length * ZONE_SECONDS))
}
/** Secondi nel cerchio dell'Altare del potere per `charges` cariche di un altare (12, 18, 26 s). */
export const powerChargeSecs = (charges: number): number => {
  let t = 0
  for (let k = 0; k < Math.ceil(charges - 1e-9); k++) t += POWER_ALTAR.chargeSecs[Math.min(k, POWER_ALTAR.chargeSecs.length - 1)]! * Math.min(1, charges - k)
  return t
}
/** L'alleato dell'Ambra è nella squadra. */
export const hasAmber = (picks: Build['mapPicks']): boolean => !!picks?.some(z => z.fossil === 'amber')
