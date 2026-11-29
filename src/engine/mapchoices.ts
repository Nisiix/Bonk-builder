/**
 * Elementi della mappa da prendere o lasciare, per modalità e difficoltà (dati in data/map-elements.ts).
 *
 * Il motore sceglie tratto per tratto (zone 1, 2, 3; senza fine: i tratti delle fasi), in modo goloso, con il punteggio
 * della modalità (Speedrun: il tempo della corsa col piano). Le difficoltà in più passano dalla statistica
 * «difficulty» e dalla quantità di nemici del giocatore, come nel gioco (vita, danni e apparizioni dei nemici).
 * - Ditto: la copia migliore tra gli strumenti della build non al massimo (una per Ditto);
 * - Altare di Gengar: sì se il punteggio sale con +XP, +₽ e la difficoltà in più;
 * - Altare maledetto e Poké Ball maledetta: il premio è uno strumento a caso, che il motore non sa valutare; si dice
 *   «sì» solo se già il costo (più nemici, più difficoltà) alza il punteggio, altrimenti «non valutato»;
 * - Rovine del Fossile: il Domo con la benedizione ancestrale attesa contro nessun fossile; Helix (strumenti a caso) e
 *   Ambra (alleato) non valutati;
 * - Altare della sfida, Grido di Rhydon, Altare del potere, Gabbia: non valutati (vedi MAP_UNMODELED).
 */
import { BLESSING_RARITY_MULT } from '../../data/blessings'
import { CURSED_ALTAR, CURSED_BALL, DITTO, FOSSILS, FOSSIL_COUNT, GENGAR } from '../../data/map-elements'
import type { FossilKey, MapCount } from '../../data/map-elements'
import { eligibleBlessings, pickWeights } from './blessings'
import { blessingAmount } from './effects'
import { mapCount, mapSize } from './economy'
import { resolveBuild } from './mapmods'
import { CLASSIC_ZONES } from './pressure'
import type { Build, GameData, MapZonePick, Objective } from './types'

export type MapElementKey = 'ditto' | 'gengar' | 'altare-maledetto' | 'poke-ball-maledetta' | 'fossile' | 'altare-sfida' | 'grido-rhydon' | 'altare-potere' | 'gabbia'
export type MapVerdict = 'si' | 'no' | 'non-valutato'

/** Consiglio per un elemento della mappa (solo nomi nella pagina). */
export interface MapChoice {
  key: MapElementKey
  verdict: MapVerdict
  /** Zone (da 1; senza fine: tratti) in cui prenderlo. */
  zones?: number[]
  /** Ditto: strumenti da copiare, nell'ordine (distinti). */
  items?: string[]
  /** Fossile consigliato. */
  option?: FossilKey
}
export interface MapAdvice { choices: MapChoice[]; unmodeled: string[]; /** Modalità senza fine: tratti invece di zone. */ endless?: boolean }

/** Note «non valutato» degli elementi della mappa. */
export const MAP_UNMODELED: readonly string[] = [
  'mappa: strumenti a caso dell\'altare maledetto, della Poké Ball maledetta e del Fossile Helix non valutati (il motore sceglie gli strumenti della build)',
  'mappa: imboscata della Poké Ball maledetta e lotta dell\'Altare della sfida non valutate (KO in più e pericolo)',
  'mappa: alleato del Fossile Ambra (Aerodactyl) non valutato: il motore non modella gli alleati',
  'mappa: Grido di Rhydon non valutato (guardiano più forte, Mega Ball in più)',
  'mappa: Altare del potere non valutato: il motore non modella la Forma Massima',
  'mappa: Gabbia non valutata (esperienza in più per ₽)',
  'mappa: le scelte valgono per tutta la partita nella build finale (le fasi le tengono fino al loro tratto)',
]

/** Elementi sempre non valutati (vedi MAP_UNMODELED). */
const ALWAYS_UNMODELED: MapElementKey[] = ['altare-sfida', 'grido-rhydon', 'altare-potere', 'gabbia']

const EPS = 1e-9

/** Usi attesi tra a e b s nella modalità senza fine: tutti all'inizio, poi uno ogni `respawn` s per oggetto. */
const usesBetween = (n: number, respawn: number | undefined, a: number, b: number) =>
  n * ((a === 0 ? 1 : 0) + (respawn ? Math.max(0, b - a) / respawn : 0))

/** Quanti di un elemento in ogni tratto (classica: per zona; senza fine: i tre tratti fino a `T`). */
export function elementCounts(c: MapCount, size: number, endless: boolean, T = 0, phaseSecs = Infinity): number[] {
  const n = (x: number) => (c.scaled ? mapCount(x, size) : x)
  if (!endless) return Array.from({ length: CLASSIC_ZONES }, () => n(c.classic))
  const bounds = [0, Math.min(T, phaseSecs), Math.min(T, 2 * phaseSecs), T]
  return [0, 1, 2].map(z => (z > 0 && bounds[z + 1]! - bounds[z]! <= EPS ? 0 : usesBetween(n(c.endless), c.respawn, bounds[z]!, bounds[z + 1]!)))
}

/** Contesto della scelta: punteggio della modalità e, senza fine, i secondi sopravvissuti e la durata dei tratti. */
export interface MapCtx {
  score: (b: Build) => number
  /** Ordine delle chiavi del Fossile Domo (assente = `score`; lo Speedrun usa le lotte, più rapide del piano). */
  rank?: (b: Build) => number
  endlessSec?: number; endlessPhaseSecs?: number
  /**
   * Livello che la build raggiunge nella sua partita (KO: fine zona 3; senza fine: alla morte); null se non stimato.
   * Con questo la scelta conta l'esperienza in più o in meno (Gengar, nemici in più): vedi MAP_LEVEL_SHIFT.
   */
  levelOf?: (b: Build) => number | null
}

/**
 * Scelta del motore: con `levelOf` un elemento che cambia il livello raggiunto sposta il livello della build di
 * altrettanto (statistiche del livello); le scelte di livello in più non si spendono (prudente).
 */
export const MAP_LEVEL_SHIFT = true

/** Build con gli elementi della mappa `picks`. */
export const withMapPicks = (b: Build, picks: MapZonePick[]): Build => {
  const out: Build = { ...b }
  const kept = picks.map(clean)
  while (kept.length && !Object.keys(kept[kept.length - 1]!).length) kept.pop()
  if (kept.length) out.mapPicks = kept
  else delete out.mapPicks
  return out
}
const clean = (z: MapZonePick): MapZonePick => {
  const o: MapZonePick = {}
  if (z.ditto?.length) o.ditto = [...z.ditto]
  if (z.gengar) o.gengar = z.gengar
  if (z.cursedAltar) o.cursedAltar = z.cursedAltar
  if (z.cursedBalls) o.cursedBalls = z.cursedBalls
  if (z.fossil) o.fossil = z.fossil
  if (z.dome && Object.keys(z.dome).length) o.dome = { ...z.dome }
  return o
}

/**
 * Benedizione ancestrale attesa del Fossile Domo per la build: offerta di 3 chiavi diverse (tra quelle che la build
 * può ricevere), alla rarità leggendaria × 1,5; si prende la migliore per guadagno nel punteggio.
 */
export function domeKeys(build: Build, data: GameData, score: (b: Build) => number): Record<string, number> {
  const d = FOSSILS.dome
  const e = BLESSING_RARITY_MULT[d.min]! * d.mult
  const b0 = score(build)
  const zones = build.blessings ?? []
  const gains = eligibleBlessings(build, data).map(b => {
    const amt = blessingAmount(b.key, e)
    return { k: b.key, amt, g: score({ ...build, blessings: [...zones, { keys: { [b.key]: amt } }] }) - b0 }
  }).sort((a, b) => b.g - a.g || (a.k < b.k ? -1 : 1))
  const w = pickWeights(gains.length, d.offers, d.picks)
  const out: Record<string, number> = {}
  gains.forEach((x, i) => { if (w[i]! > EPS) out[x.k] = w[i]! * x.amt })
  return out
}

/**
 * Elementi della mappa per la build `base` (senza i suoi elementi) e la modalità. Ritorna gli elementi per tratto e
 * il consiglio per la pagina.
 */
export interface MapCounts { gengar: number[]; altar: number[]; balls: number[]; fossil: number[] }
export function chooseMapPicks(base: Build, data: GameData, objective: Objective, ctx: MapCtx): { picks: MapZonePick[]; advice: MapAdvice; counts: MapCounts } {
  const build: Build = { ...base }
  delete build.mapPicks
  const endless = objective === 'survival'
  const size = mapSize(data, build.map)
  const T = ctx.endlessSec ?? 0, P = ctx.endlessPhaseSecs ?? Infinity
  const counts = (c: MapCount) => elementCounts(c, size, endless, T, P)
  const ditto = counts(DITTO), gengar = counts(GENGAR), altar = counts(CURSED_ALTAR), balls = counts(CURSED_BALL), fossil = counts(FOSSIL_COUNT)
  const picks: MapZonePick[] = []
  const cur = () => withMapPicks(build, picks)
  const L0 = MAP_LEVEL_SHIFT && ctx.levelOf ? ctx.levelOf(build) : null
  const shift = (b: Build): Build => {
    if (L0 === null || !ctx.levelOf || !b.mapPicks?.length) return b
    const L = ctx.levelOf(b)
    return L === null ? b : { ...b, level: Math.max(1, b.level + L - L0) }
  }
  const val = (b: Build) => { const v = ctx.score(shift(b)); return Number.isFinite(v) ? v : -1e9 }
  let now = val(cur())
  // Ditto: usi interi cumulati (senza fine i Ditto ricompaiono)
  let dittoDone = 0, dittoCum = 0
  for (let z = 0; z < 3; z++) {
    const zp: MapZonePick = {}
    picks.push(zp)
    // Ditto: la copia migliore, una per uso
    dittoCum += ditto[z] ?? 0
    for (; dittoDone < Math.floor(dittoCum + EPS); dittoDone++) {
      const have = resolveBuild(cur(), data).items
      let best: string | null = null, bestV = now
      for (const k of Object.keys(have).sort()) {
        const max = data.items.find(i => i.key === k)?.max ?? 0
        if (!((have[k] ?? 0) > 0 && have[k]! < max)) continue
        const v = val(withMapPicks(build, [...picks.slice(0, z), { ...zp, ditto: [...(zp.ditto ?? []), k] }]))
        if (v > bestV + EPS) { bestV = v; best = k }
      }
      if (!best) { dittoDone = Math.floor(dittoCum + EPS); break }
      zp.ditto = [...(zp.ditto ?? []), best]; now = bestV
    }
    // prova di un elemento: lo tiene se il punteggio sale
    const tryPick = (patch: MapZonePick): boolean => {
      const trial = { ...zp, ...patch }
      const v = val(withMapPicks(build, [...picks.slice(0, z), trial]))
      if (v > now + EPS) { Object.assign(zp, patch); now = v; return true }
      return false
    }
    if ((fossil[z] ?? 0) >= 1 - EPS) {
      const keys = domeKeys(cur(), data, ctx.rank ?? val)
      tryPick({ fossil: 'dome', dome: keys })
    }
    if ((gengar[z] ?? 0) > EPS) tryPick({ gengar: gengar[z] })
    if ((altar[z] ?? 0) > EPS) tryPick({ cursedAltar: altar[z] })
    if ((balls[z] ?? 0) > EPS) {
      const n = balls[z]!
      for (let k = 1; k <= Math.ceil(n - EPS); k++) if (!tryPick({ cursedBalls: Math.min(n, k) })) break
    }
  }
  const final = withMapPicks(build, picks)
  const cs = { gengar, altar, balls, fossil }
  return { picks: final.mapPicks ?? [], advice: mapAdviceOf(final.mapPicks ?? [], endless, cs), counts: cs }
}

/** Consiglio per la pagina dagli elementi scelti. */
export function mapAdviceOf(picks: MapZonePick[], endless: boolean, counts: MapCounts): MapAdvice {
  const zonesOf = (f: (z: MapZonePick) => boolean) => picks.flatMap((z, i) => (f(z) ? [i + 1] : []))
  const items: string[] = []
  for (const z of picks) for (const k of z.ditto ?? []) if (!items.includes(k)) items.push(k)
  const any = (xs: number[]) => xs.some(x => x > EPS)
  const choices: MapChoice[] = []
  choices.push(items.length ? { key: 'ditto', verdict: 'si', items, zones: zonesOf(z => !!z.ditto?.length) } : { key: 'ditto', verdict: 'no' })
  if (any(counts.gengar)) {
    const zs = zonesOf(z => !!z.gengar)
    choices.push(zs.length ? { key: 'gengar', verdict: 'si', zones: zs } : { key: 'gengar', verdict: 'no' })
  }
  if (any(counts.fossil)) {
    const zs = zonesOf(z => z.fossil === 'dome')
    choices.push(zs.length ? { key: 'fossile', verdict: 'si', option: 'dome', zones: zs } : { key: 'fossile', verdict: 'no' })
  }
  // premio non valutato: «sì» solo se già il costo conviene
  for (const [key, f, c] of [['altare-maledetto', (z: MapZonePick) => !!z.cursedAltar, counts.altar], ['poke-ball-maledetta', (z: MapZonePick) => !!z.cursedBalls, counts.balls]] as const) {
    if (!any(c)) continue
    const zs = zonesOf(f)
    choices.push(zs.length ? { key, verdict: 'si', zones: zs } : { key, verdict: 'non-valutato' })
  }
  for (const key of ALWAYS_UNMODELED) {
    if (endless && (key === 'grido-rhydon' || key === 'gabbia')) continue
    choices.push({ key, verdict: 'non-valutato' })
  }
  return { choices, unmodeled: [...MAP_UNMODELED], ...(endless ? { endless: true } : {}) }
}

/** Nessun elemento (senza mappa o simulazione). */
export const emptyMapAdvice = (): MapAdvice => ({ choices: [], unmodeled: [...MAP_UNMODELED] })

/** Note in italiano degli elementi della mappa di un tratto (solo nomi). `name`: nome di uno strumento. */
export function mapNotes(z: MapZonePick | undefined, endless: boolean, name: (item: string) => string): string[] {
  if (!z) return []
  const where = endless ? 'in questo tratto' : 'della zona'
  const out: string[] = []
  if (z.ditto?.length) out.push(`Ditto ${where}: copia ${z.ditto.map(name).join(', poi ')}.`)
  if (z.gengar) out.push(`Altare di Gengar ${where}: prendilo.`)
  if (z.fossil === 'dome') out.push(`Rovine del Fossile ${where}: Fossile Domo.`)
  if (z.cursedAltar) out.push(`Altare maledetto ${where}: prendilo.`)
  if (z.cursedBalls) out.push(`Poké Ball maledette ${where}: aprile.`)
  return out
}

/** Nomi italiani degli elementi della mappa e dei fossili (guida del gioco). */
export const MAP_ELEMENT_NAME: Record<MapElementKey, string> = {
  ditto: 'Ditto', gengar: 'Altare di Gengar', 'altare-maledetto': 'Altare maledetto', 'poke-ball-maledetta': 'Poké Ball maledetta',
  fossile: 'Rovine del Fossile', 'altare-sfida': 'Altare della sfida', 'grido-rhydon': 'Grido di Rhydon', 'altare-potere': 'Altare del potere', gabbia: 'Gabbia',
}
export const FOSSIL_NAME: Record<FossilKey, string> = { helix: 'Fossile Helix', dome: 'Fossile Domo', amber: 'Ambra Antica' }
