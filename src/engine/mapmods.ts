/**
 * Effetti degli elementi della mappa scelti (Build.mapPicks, data/map-elements.ts) sulla build: mod del gruppo dei mod
 * temporanei (Gengar, altare maledetto, Poké Ball maledette, PS massimi del fossile), le copie di Ditto negli strumenti
 * e la benedizione del Fossile Domo. La scelta è in mapchoices.ts.
 */
import { CURSED_ALTAR, CURSED_BALL, FOSSILS, GENGAR } from '../../data/map-elements'
import type { BlessingZone, Build, GameData, Mod } from './types'

/** Prefisso delle sorgenti degli elementi della mappa (contributi e categorie). */
export const MAP_SOURCE = 'mappa:'

/** Mul ripetuto `n` volte nel gruppo dei mod temporanei: i mul ≥ 1 si sommano (1 + n(m − 1)), quelli < 1 si moltiplicano. */
const repeat = (m: Mod, n: number): Mod => (m.mul === undefined ? { stat: m.stat, add: (m.add ?? 0) * n } : { stat: m.stat, mul: m.mul >= 1 ? 1 + n * (m.mul - 1) : m.mul ** n })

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
  if (gengar > 0) out.push({ key: 'gengar', mods: GENGAR.mods.map(m => repeat(m, gengar)) })
  if (altar > 0) out.push({ key: 'altare-maledetto', mods: CURSED_ALTAR.mods.map(m => repeat(m, altar)) })
  if (balls > 0) out.push({ key: 'poke-ball-maledetta', mods: CURSED_BALL.mods.map(m => repeat(m, balls)) })
  for (const [k, n] of Object.entries(fossils)) out.push({ key: `fossile-${k}`, mods: [repeat({ stat: 'maxHp', mul: FOSSILS[k as keyof typeof FOSSILS].maxHp }, n)] })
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
