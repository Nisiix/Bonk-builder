/**
 * Elementi della mappa da prendere o lasciare, per modalità e difficoltà (dati in data/map-elements.ts).
 *
 * Il motore sceglie tratto per tratto (zone 1, 2, 3; senza fine: i tratti delle fasi), in modo goloso, con il punteggio
 * della modalità (Speedrun: il tempo della corsa col piano). Le difficoltà in più passano dalla statistica
 * «difficulty» e dalla quantità di nemici del giocatore, come nel gioco (vita, danni e apparizioni dei nemici).
 * - Ditto: la copia migliore tra gli strumenti della build non al massimo (una per Ditto);
 * - Altare di Gengar: sì se il punteggio sale con +XP, +₽ e la difficoltà in più;
 * - Altare maledetto, Poké Ball maledetta, Fossile Helix: strumenti a caso attesi (randomitems.ts), presi solo se
 *   servono; sì se premio e costo insieme alzano il punteggio;
 * - Rovine del Fossile: il migliore tra Domo (benedizione ancestrale attesa), Helix (meglio di 2 strumenti epici o
 *   leggendari a caso) e Ambra (alleato Aerodactyl, runtime.ts), o nessuno;
 * - Gabbia (classica): mezzo livello di esperienza (contato nella scelta come Gengar); il prezzo in ₽ non è valutato;
 * - Grido di Rhydon (classica): 0–3 grida, guardiano della zona più forte, una cassa gratis per grido;
 * - Altare della sfida: la cassa gratis; la lotta non è valutata (KO in più e pericolo); nello Speedrun non valutato
 *   (il tempo della lotta);
 * - Altare del potere: 3 cariche di Forma Massima per altare (mod e colpi per la frazione del tempo con la forma);
 *   nello Speedrun costa i secondi nel cerchio.
 */
import { BLESSING_RARITY_MULT } from '../../data/blessings'
import { CURSED_BALL_RARITY, FREE_CHEST_MIN_RARITY } from '../../data/item-roll'
import { CAGE, CHALLENGE_ALTAR, CURSED_ALTAR, CURSED_BALL, DITTO, FOSSILS, FOSSIL_COUNT, GENGAR, POWER_ALTAR, RHYDON } from '../../data/map-elements'
import type { FossilKey, MapCount } from '../../data/map-elements'
import { eligibleBlessings, pickWeights } from './blessings'
import { blessingAmount } from './effects'
import { mapCount, mapSize, xpToNext } from './economy'
import { buildStats } from './objectives'
import { addGifts, giftsOf, rollOdds, takenOf } from './randomitems'
import type { RollCtx } from './randomitems'
import { powerChargeSecs, resolveBuild } from './mapmods'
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
  /** Quanti per zona (allineati a `zones`): grida di Rhydon. */
  counts?: number[]
}
export interface MapAdvice { choices: MapChoice[]; unmodeled: string[]; /** Modalità senza fine: tratti invece di zone. */ endless?: boolean }

/** Note «non valutato» degli elementi della mappa. */
export const MAP_UNMODELED: readonly string[] = [
  'mappa: strumenti a caso (altare maledetto, Poké Ball maledetta, Fossile Helix, casse gratis) come copie attese: contano statistiche ed effetti fissi, non gli effetti in partita; solo i più probabili (95% del tiro, al più 24); livello del tiro stimato (livello finale × zona / 3)',
  'mappa: imboscata della Poké Ball maledetta e lotta dell\'Altare della sfida non valutate (KO in più e pericolo)',
  'mappa: alleato dell\'Ambra (Aerodactyl) stimato col legame al massimo e i colpi con le statistiche della build; Limonata, Poké Bambola e Friend Ball non contano per lui',
  'mappa: Forma Massima stimata come frazione del tempo (cariche × 25 s sui secondi del tratto); bonus della Mega o della forma Gigamax, campi e calpestio non valutati; tipo dei colpi: il primo del Pokémon',
  'mappa: prezzo in ₽ della Gabbia non valutato; la sua esperienza e quella di Gengar contano nella scelta, non nel punteggio',
  'mappa: le scelte si valutano con la partita a fasi (ogni tratto con la build della sua fase, poi la build finale); l\'esperienza in più di Gengar e Gabbia sposta solo il livello della build finale',
]

/** Elementi sempre non valutati (vedi MAP_UNMODELED). */
const ALWAYS_UNMODELED: MapElementKey[] = []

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
  /**
   * Build delle fasi (Inizio, Metà) senza elementi della mappa: nel tratto z Ditto copia solo strumenti che la fase
   * ha già, e gli strumenti a caso si tirano al livello della fase. `score` valuta la partita a fasi.
   */
  phaseBuilds?: Build[]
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
  if (z.cages) o.cages = z.cages
  if (z.rhydon) o.rhydon = z.rhydon
  if (z.challenges) o.challenges = z.challenges
  if (z.power) o.power = z.power
  if (z.gifts && Object.keys(z.gifts).length) o.gifts = { ...z.gifts }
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
export interface MapCounts { gengar: number[]; altar: number[]; balls: number[]; fossil: number[]; cage?: number[]; rhydon?: number[]; challenge?: number[]; power?: number[]; /** Speedrun: la lotta dell'Altare della sfida non è valutata. */ speed?: boolean }
export function chooseMapPicks(base: Build, data: GameData, objective: Objective, ctx: MapCtx): { picks: MapZonePick[]; advice: MapAdvice; counts: MapCounts } {
  const build: Build = { ...base }
  delete build.mapPicks
  const endless = objective === 'survival'
  const size = mapSize(data, build.map)
  const T = ctx.endlessSec ?? 0, P = ctx.endlessPhaseSecs ?? Infinity
  const counts = (c: MapCount) => elementCounts(c, size, endless, T, P)
  const ditto = counts(DITTO), gengar = counts(GENGAR), altar = counts(CURSED_ALTAR), balls = counts(CURSED_BALL), fossil = counts(FOSSIL_COUNT)
  const speed = objective === 'speed'
  const cage = counts(CAGE), challenge = counts(CHALLENGE_ALTAR), power = counts(POWER_ALTAR)
  const rhydon = endless ? [0, 0, 0] : Array.from({ length: CLASSIC_ZONES }, () => RHYDON.maxRoars)
  const picks: MapZonePick[] = []
  const cur = () => withMapPicks(build, picks)
  const L0 = MAP_LEVEL_SHIFT && ctx.levelOf ? ctx.levelOf(build) : null
  const Lf = Math.max(1, L0 ?? build.level)
  /** Livello stimato alla fine del tratto `z` (per il tiro degli strumenti e l'esperienza della Gabbia). */
  const levelAt = (z: number) => Math.max(1, Math.round(ctx.phaseBuilds?.[z]?.level ?? Lf * (z + 1) / CLASSIC_ZONES))
  /** Livelli in più dalle Gabbie (mezzo livello al momento, contato al livello finale). */
  const cageLevels = (b: Build) => (b.mapPicks ?? []).reduce((a, z, i) => a + (z.cages ?? 0) * CAGE.xpShare * xpToNext(levelAt(i)) / xpToNext(Lf), 0)
  const shift = (b: Build): Build => {
    if (!b.mapPicks?.length) return b
    let level = b.level
    if (L0 !== null && ctx.levelOf) { const L = ctx.levelOf(b); if (L !== null) level += L - L0 }
    level += cageLevels(b)
    return level === b.level ? b : { ...b, level: Math.max(1, level) }
  }
  /** Speedrun (punteggio: − secondi): secondi nel cerchio dell'Altare del potere (3 cariche per altare). */
  const extraSecs = (b: Build) => (speed ? (b.mapPicks ?? []).reduce((a, z) => { const p = z.power ?? 0, per = Math.min(POWER_ALTAR.charges, p); return a + (per > 0 ? powerChargeSecs(per) * p / per : 0) }, 0) : 0)
  const val = (b: Build) => { const v = ctx.score(shift(b)) - extraSecs(b); return Number.isFinite(v) ? v : -1e9 }
  let now = val(cur())
  // strumenti a caso: guadagno di una copia in più (sulla build all'inizio, con l'ordine di `rank`), in cache
  const rank = ctx.rank ?? ctx.score
  const stats = buildStats(build, data, objective)
  const luck = stats?.luck ?? 0
  const types = data.mons.find(m => m.key === build.monKey)?.types ?? []
  const r0 = rank(build)
  const gains = new Map<string, number>()
  const gain = (k: string) => {
    let g = gains.get(k)
    if (g === undefined) { const v = rank(withMapPicks(build, [{ gifts: { [k]: 1 } }])); g = Number.isFinite(v) && Number.isFinite(r0) ? v - r0 : -Infinity; gains.set(k, g) }
    return g
  }
  /** Copie possedute ora (build, Ditto e strumenti a caso attesi, arrotondati): quelle al massimo non escono più. */
  const owned = () => {
    const b = cur(), out: Record<string, number> = { ...resolveBuild(b, data).items }
    for (const [k, w] of Object.entries(giftsOf(b))) out[k] = (out[k] ?? 0) + Math.round(w)
    return out
  }
  const taken = (z: number, min: number, choices = 1) => {
    const rc: RollCtx = { luck, level: levelAt(z), zone: Math.min(z + 1, CLASSIC_ZONES), types }
    return takenOf(rollOdds(owned(), data, rc, min), gain, choices)
  }
  // Ditto: usi interi cumulati (senza fine i Ditto ricompaiono)
  let dittoDone = 0, dittoCum = 0
  for (let z = 0; z < 3; z++) {
    const zp: MapZonePick = {}
    picks.push(zp)
    // Ditto: la copia migliore, una per uso
    dittoCum += ditto[z] ?? 0
    for (; dittoDone < Math.floor(dittoCum + EPS); dittoDone++) {
      // strumenti che hai in questo tratto: quelli della fase (con le copie di Ditto già fatte), poi la build finale
      const pb = ctx.phaseBuilds?.[z]
      const have = resolveBuild(pb ? { ...pb, mapPicks: [...picks.slice(0, z), zp] } : cur(), data).items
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
    const trial = (patch: MapZonePick) => val(withMapPicks(build, [...picks.slice(0, z), { ...zp, ...patch }]))
    // prova di un elemento: lo tiene se il punteggio sale
    const tryPick = (patch: MapZonePick): boolean => {
      const v = trial(patch)
      if (v > now + EPS) { Object.assign(zp, patch); now = v; return true }
      return false
    }
    /** Strumenti a caso in più nel tratto (`n` tiri dello stesso tipo). */
    const plus = (got: Record<string, number>, n = 1) => addGifts(zp.gifts, got, n)
    // Rovine del Fossile: il migliore tra Domo ed Helix
    if ((fossil[z] ?? 0) >= 1 - EPS) {
      const options: MapZonePick[] = [
        { fossil: 'dome', dome: domeKeys(cur(), data, ctx.rank ?? val) },
        { fossil: 'helix', gifts: plus(taken(z, FOSSILS.helix.minRarity, FOSSILS.helix.items)) },
        // l'alleato una volta sola
        ...(picks.slice(0, z).some(p => p.fossil === 'amber') ? [] : [{ fossil: 'amber' } as MapZonePick]),
      ]
      let best: MapZonePick | null = null, bestV = now
      for (const o of options) { const v = trial(o); if (v > bestV + EPS) { bestV = v; best = o } }
      if (best) { Object.assign(zp, best); now = bestV }
    }
    if ((gengar[z] ?? 0) > EPS) tryPick({ gengar: gengar[z] })
    if ((altar[z] ?? 0) > EPS) tryPick({ cursedAltar: altar[z], gifts: plus(taken(z, CURSED_ALTAR.itemMinRarity), altar[z]) })
    if ((balls[z] ?? 0) > EPS) {
      const n = balls[z]!
      const p = Math.min(CURSED_BALL.betterMax, CURSED_BALL.betterChance * (1 + luck / 100))
      const one = addGifts(addGifts({}, taken(z, CURSED_BALL_RARITY.better), p), taken(z, CURSED_BALL_RARITY.worse), 1 - p)
      const before = zp.gifts
      for (let k = 1; k <= Math.ceil(n - EPS); k++) if (!tryPick({ cursedBalls: Math.min(n, k), gifts: addGifts(before, one, Math.min(n, k)) })) break
    }
    if ((cage[z] ?? 0) > EPS) tryPick({ cages: cage[z] })
    if ((power[z] ?? 0) > EPS) tryPick({ power: POWER_ALTAR.charges * power[z]! })
    if (!speed && (challenge[z] ?? 0) > EPS) tryPick({ challenges: challenge[z], gifts: plus(taken(z, FREE_CHEST_MIN_RARITY), challenge[z]) })
    if ((rhydon[z] ?? 0) > 0) {
      const chest = taken(z, FREE_CHEST_MIN_RARITY), before = zp.gifts
      for (let k = 1; k <= rhydon[z]!; k++) if (!tryPick({ rhydon: k, gifts: addGifts(before, chest, k) })) break
    }
  }
  const final = withMapPicks(build, picks)
  const cs: MapCounts = { gengar, altar, balls, fossil, cage, rhydon, challenge, power, ...(speed ? { speed } : {}) }
  return { picks: final.mapPicks ?? [], advice: mapAdviceOf(final.mapPicks ?? [], endless, cs), counts: cs }
}

/** Consiglio per la pagina dagli elementi scelti. */
export function mapAdviceOf(picks: MapZonePick[], endless: boolean, counts: MapCounts): MapAdvice {
  const zonesOf = (f: (z: MapZonePick) => boolean) => picks.flatMap((z, i) => (f(z) ? [i + 1] : []))
  const items: string[] = []
  for (const z of picks) for (const k of z.ditto ?? []) if (!items.includes(k)) items.push(k)
  const any = (xs: number[] | undefined) => !!xs?.some(x => x > EPS)
  const choices: MapChoice[] = []
  choices.push(items.length ? { key: 'ditto', verdict: 'si', items, zones: zonesOf(z => !!z.ditto?.length) } : { key: 'ditto', verdict: 'no' })
  const yesNo = (key: MapElementKey, c: number[] | undefined, f: (z: MapZonePick) => boolean) => {
    if (!any(c)) return
    const zs = zonesOf(f)
    choices.push(zs.length ? { key, verdict: 'si', zones: zs } : { key, verdict: 'no' })
  }
  yesNo('gengar', counts.gengar, z => !!z.gengar)
  if (any(counts.fossil)) {
    const opt = (['dome', 'helix', 'amber'] as const).map(o => ({ o, zs: zonesOf(z => z.fossil === o) })).sort((a, b) => b.zs.length - a.zs.length)[0]!
    choices.push(opt.zs.length ? { key: 'fossile', verdict: 'si', option: opt.o, zones: opt.zs } : { key: 'fossile', verdict: 'no' })
  }
  yesNo('altare-maledetto', counts.altar, z => !!z.cursedAltar)
  yesNo('poke-ball-maledetta', counts.balls, z => !!z.cursedBalls)
  yesNo('gabbia', counts.cage, z => !!z.cages)
  if (counts.speed && any(counts.challenge)) choices.push({ key: 'altare-sfida', verdict: 'non-valutato' })
  else yesNo('altare-sfida', counts.challenge, z => !!z.challenges)
  yesNo('altare-potere', counts.power, z => !!z.power)
  if (any(counts.rhydon)) {
    const zs = zonesOf(z => !!z.rhydon)
    choices.push(zs.length ? { key: 'grido-rhydon', verdict: 'si', zones: zs, counts: zs.map(i => picks[i - 1]!.rhydon!) } : { key: 'grido-rhydon', verdict: 'no' })
  }
  for (const key of ALWAYS_UNMODELED) choices.push({ key, verdict: 'non-valutato' })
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
  if (z.fossil === 'helix') out.push(`Rovine del Fossile ${where}: Fossile Helix.`)
  if (z.fossil === 'amber') out.push(`Rovine del Fossile ${where}: Ambra Antica.`)
  if (z.power) out.push(`Altare del potere ${where}: carica la Forma Massima.`)
  if (z.cursedAltar) out.push(`Altare maledetto ${where}: prendilo.`)
  if (z.cursedBalls) out.push(`Poké Ball maledette ${where}: aprile.`)
  if (z.cages) out.push(`Gabbie ${where}: aprile.`)
  if (z.challenges) out.push(`Altare della sfida ${where}: affrontalo.`)
  if (z.rhydon) out.push(`Grido di Rhydon ${where}: ${z.rhydon === 1 ? '1 grido' : `${z.rhydon} grida`} prima del guardiano.`)
  return out
}

/** Nomi italiani degli elementi della mappa e dei fossili (guida del gioco). */
export const MAP_ELEMENT_NAME: Record<MapElementKey, string> = {
  ditto: 'Ditto', gengar: 'Altare di Gengar', 'altare-maledetto': 'Altare maledetto', 'poke-ball-maledetta': 'Poké Ball maledetta',
  fossile: 'Rovine del Fossile', 'altare-sfida': 'Altare della sfida', 'grido-rhydon': 'Grido di Rhydon', 'altare-potere': 'Altare del potere', gabbia: 'Gabbia',
}
export const FOSSIL_NAME: Record<FossilKey, string> = { helix: 'Fossile Helix', dome: 'Fossile Domo', amber: 'Ambra Antica' }
