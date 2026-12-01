import { guardianOf, resolveBuild } from './mapmods'
import { applyModGroups, applyTypeBoost, baseStatsFor, collectEffects, finalizeStats } from './effects'
import type { Unmodeled } from './effects'
import {
  ARCH_DPS_ESTIMATED, ARCH_UNMODELED, ARCH_UNMODELED_REASON, ARMOR_IS_ESTIMATED, FUSION_IS_ESTIMATED, FUSION_MAX_STARS,
  armorReduction, damageTakenFraction, fusionCooldown, fusionDps, fusionHitsPerSec, fusionMods, fusionTypeCls, hitsPerUse, incomingTypeFactor, moveCooldown, moveDps, moveMods, moveReach, moveUptime,
  resolveFusion,
} from './combat'
import type { DpsCtx, EnemyMix } from './combat'
import { applyRuntime } from './runtime'
import type { MovePart } from './runtime'
import { translate } from './i18n'
import {
  BOSS_DAMAGE_UNMODELED, BOSS_HITS_UNMODELED, CLASSIC_UNMODELED, CLASSIC_ZONES, DEFAULT_TIER, ENDLESS_UNMODELED, KO_UNMODELED, PRESSURE_UNMODELED, SPEED_UNMODELED,
  difficultyOf, endlessTable, pressureTable, simulateEndless, simulateKos, simulateSpeedrun,
} from './pressure'
import type { PressureInput, PressureResult } from './pressure'
import { economyEstimate, economyParts, endlessLevel } from './economy'
import type { EconomyParts } from './economy'
import type { EconomyEstimate } from './economy'
import { MOVE_LEVEL } from './stats'
import { mapWeather, WEATHER_MOVES, weatherMovesOf, withWeatherMove } from './weather'
import type { Build, FusionDef, GameData, MoveDef, Objective, StatBlock } from './types'

export interface ScoreBreakdown {
  total: number
  /**
   * dps: DPS su un bersaglio singolo, i boss della mappa (× danno a élite e jefes); ehp: PS effettivi con
   * il recupero di WINDOW_SECONDS; clear: danno alle ondate (DPS sui nemici della mappa × area).
   */
  axes: { dps: number; ehp: number; clear: number }
  contributions: { source: string; label: string; delta: number }[]
  unmodeled: { source: string; reason: string }[]
  /** Effetti senza effetto sul combattimento simulato (categoria neutra, non contano tra i «non valutati»). */
  neutral: { source: string; reason: string }[]
  /** Effetti di economia (aiutano a completare la build prima): non contano tra i «non valutati». */
  economy: { source: string; reason: string }[]
  /** Stima dell'economia della partita classica (Poké Ball e livello), assente senza mappa o dati. */
  econ?: EconomyEstimate
  /** Formule globali stimate: fusioni (se la build ha Unioni) e armatura (se ARMOR_IS_ESTIMATED). */
  estimated: boolean
  /** Sorgenti il cui effetto (speciale o la mossa senza anteprima del gioco) è una stima. */
  estimatedSources: string[]
  /** Simulazione delle ondate (assente senza mappa o senza direttore nei dati): secondi sopravvissuti. */
  survivedSec?: number
  /** KO stimati della classifica (partita classica e Prórroga incassata). */
  kos?: number
  /** Vittoria viva (KO e Speedrun) o fine della modalità senza fine raggiunta. */
  completed?: boolean
  /** Speedrun: secondi della corsa (lotte con i boss). */
  runSec?: number
  /** PS minimi lungo la partita / PS massimi (spareggio). */
  margin?: number
  /**
   * Speedrun col farm (speedplan.ts): per zona tragitto, risveglio del guardiano (s di zona) e lotta; tragitto nel
   * santuario, lotta col leggendario e livello all'ingresso. Con il piano runSec è la durata della corsa intera.
   */
  speed?: { zones: { travelSec: number; wakeSec: number; fightSec: number }[]; sanctuarySec: number; legendarySec: number; level: number }
}

/**
 * Pesi del punteggio Σ peso · ln(asse) (sommano a 1), usati solo senza simulazione (nessuna mappa, o dati della
 * modalità assenti) e per l'asse principale delle barre. Sono una scelta del motore, non valori del gioco.
 * - speed: la corsa è la somma delle lotte con i boss (DPS sui boss) e va finita vivi (PS effettivi).
 * - damage: danno totale su tante ondate (DPS sui nemici della mappa × area) e un po' di sopravvivenza.
 * - survival: soprattutto i PS effettivi con il recupero; un po' di pulizia e di DPS sui boss.
 * Con una mappa e i dati del gioco i punteggi vengono dalla simulazione (vedi runScore).
 */
export const OBJECTIVE_WEIGHTS: Record<Objective, { dps: number; ehp: number; clear: number }> = {
  speed: { dps: 0.7, ehp: 0.3, clear: 0 },
  damage: { dps: 0.05, ehp: 0.15, clear: 0.8 },
  survival: { dps: 0.1, ehp: 0.75, clear: 0.15 },
}

/** Una Macchina di Bill per zona, a uso singolo (gioco): al massimo 3 Unioni in una partita classica. */
export const MAX_UNIONS = 3
/** Livello di una mossa della build (Build.moveLevels; assente = MOVE_LEVEL), intero tra 1 e MOVE_LEVEL. */
export const moveLevelOf = (build: Pick<Build, 'moveLevels'>, key: string): number =>
  Math.min(MOVE_LEVEL, Math.max(1, Math.floor(build.moveLevels?.[key] ?? MOVE_LEVEL)))

/** Stati con danno nel tempo o moltiplicatore (bruciatura, veleno, maledizione): valutati in runtime.ts (coperture attese). */
export const DOT_STATUSES: ReadonlySet<string> = new Set(['burn', 'poison', 'curse'])
/** Archetipi dei proiettili semplici che rimbalzano (gioco: Proyectil e Ráfaga). */
export const BOUNCE_ARCHS: ReadonlySet<MoveDef['arch']> = new Set(['bolt', 'barrage'])

/** Classifiche del gioco per obiettivo: "Supervivencia más larga", "Victoria más rápida" (anche in Pesadilla), "Más bajas". */
export const LEADERBOARD_MODE: Record<Objective, string[]> = {
  survival: ['endless'],
  speed: ['fast', 'nightmare'],
  damage: ['kills'],
}

/** Nemici di una mappa con i loro tipi e pesi normalizzati (cache per GameData e mappa). */
const mixCache = new WeakMap<GameData, Map<string, EnemyMix[] | null>>()
export function enemyMixOf(data: GameData, mapKey: string): EnemyMix[] | null {
  let byMap = mixCache.get(data)
  if (!byMap) { byMap = new Map(); mixCache.set(data, byMap) }
  if (byMap.has(mapKey)) return byMap.get(mapKey)!
  const map = data.maps?.find(m => m.key === mapKey)
  let mix: EnemyMix[] | null = null
  if (map) {
    const mons = indexOf(data).mons
    const list = map.enemies.flatMap(e => { const m = mons.get(e.mon); return m && e.w > 0 ? [{ types: [...m.types], w: e.w }] : [] })
    const total = list.reduce((a, e) => a + e.w, 0)
    mix = total > 0 ? list.map(e => ({ types: e.types, w: e.w / total })) : null
  }
  byMap.set(mapKey, mix)
  return mix
}

/**
 * Recupero (gioco): il robo di vita scatta a ogni colpo con probabilità = robo di vita e cura 1 + 0,5% dei
 * PS massimi; cura dei drenaggi e del Cascabel Concha si somma, tutto in un budget di 5% dei PS al secondo;
 * Poción, Restos e Cascabel Alivio rigenerano anche una % dei PS; il totale × `healing`.
 */
export const WINDOW_SECONDS = 60
export const LEECH_BUDGET_PER_SEC = 0.05
export const LIFESTEAL_HEAL_BASE = 1
export const LIFESTEAL_HEAL_PER_MAXHP = 0.005
export const SHELL_BELL_DRAIN = 0.008
export const PCT_REGEN_ITEMS: Readonly<Record<string, number>> = { potion: 0.0008, leftovers: 0.0015, 'soothe-bell': 0.0005 }

interface Index { moves: Map<string, MoveDef>; mons: Map<string, GameData['mons'][number]> }
// GameData (e le sue liste) è trattato come immutabile: le cache per identità non si invalidano.
const indexCache = new WeakMap<GameData, Index>()
function indexOf(data: GameData): Index {
  let ix = indexCache.get(data)
  if (!ix) {
    ix = { moves: new Map(data.moves.map(m => [m.key, m])), mons: new Map(data.mons.map(m => [m.key, m])) }
    indexCache.set(data, ix)
  }
  return ix
}

/** Boss di una mappa (pesi uguali), per il DPS su bersaglio singolo; cache per GameData e mappa. */
const bossCache = new WeakMap<GameData, Map<string, EnemyMix[] | null>>()
export function bossMixOf(data: GameData, mapKey: string): EnemyMix[] | null {
  let byMap = bossCache.get(data)
  if (!byMap) { byMap = new Map(); bossCache.set(data, byMap) }
  if (byMap.has(mapKey)) return byMap.get(mapKey)!
  const map = data.maps?.find(m => m.key === mapKey)
  const mons = indexOf(data).mons
  const list = (map?.bosses ?? []).flatMap(k => { const m = mons.get(k); return m ? [{ types: [...m.types], w: 1 }] : [] })
  const mix = list.length ? list.map(e => ({ types: e.types, w: 1 / list.length })) : null
  byMap.set(mapKey, mix)
  return mix
}

/** resolveFusion è pura in (a, b, fusions): cache per identità degli oggetti, quindi esatta. */
const fusionCache = new WeakMap<FusionDef[], WeakMap<MoveDef, Map<MoveDef, FusionDef>>>()
function cachedFusion(a: MoveDef, b: MoveDef, fusions: FusionDef[]): FusionDef {
  let byA = fusionCache.get(fusions)
  if (!byA) { byA = new WeakMap(); fusionCache.set(fusions, byA) }
  let byB = byA.get(a)
  if (!byB) { byB = new Map(); byA.set(a, byB) }
  let f = byB.get(b)
  if (!f) { f = resolveFusion(a, b, fusions); byB.set(b, f) }
  return f
}

interface Computed { total: number; axes: { dps: number; ehp: number; clear: number }; unmodeled: Unmodeled[]; estimatedSources: string[]; run?: PressureResult; input?: PressureInput }

export interface ValidUnion { a: MoveDef; b: MoveDef; key: string; fusion: FusionDef }

/**
 * Unioni della build che diventano fusioni, come la Macchina di Bill: entrambe le mosse note, nella build
 * e in una sola Unione; non si può creare due volte la stessa fusione (tranne la glitch).
 */
export function validUnions(build: Build, data: GameData, unmodeled: Unmodeled[] = []): ValidUnion[] {
  const ix = indexOf(data)
  const out: ValidUnion[] = []
  const used = new Set<string>()
  const made = new Set<string>()
  for (const [ka, kb] of build.unions) {
    const key = `${ka}+${kb}`
    const a = ix.moves.get(ka), b = ix.moves.get(kb)
    if (!a || !b) { unmodeled.push({ source: key, reason: 'Unione con mossa sconosciuta nei dati di gioco: non valutata' }); continue }
    if (!build.moves.includes(ka) || !build.moves.includes(kb)) { unmodeled.push({ source: key, reason: 'Unione con mosse non presenti nella build: non valutata' }); continue }
    if (ka === kb || used.has(ka) || used.has(kb)) { unmodeled.push({ source: key, reason: 'mossa già in un\'altra Unione: non valutata' }); continue }
    const fusion = cachedFusion(a, b, data.fusions)
    if (fusion.kind !== 'glitch' && made.has(fusion.key)) { unmodeled.push({ source: key, reason: 'fusione già creata: il gioco non la ripete' }); continue }
    // Gioco: le mosse di clima e potenziamento entrano solo nella fusione firma (del kit del Pokémon).
    if ((ARCH_UNMODELED.has(a.arch) && a.arch !== 'random' || ARCH_UNMODELED.has(b.arch) && b.arch !== 'random') && fusion.kind !== 'signature') {
      unmodeled.push({ source: key, reason: 'mossa di clima o potenziamento: si fonde solo nella fusione firma' }); continue
    }
    // Gioco: la Macchina di Bill propone l'Unione solo quando entrambe le mosse sono al livello massimo.
    if (moveLevelOf(build, ka) < MOVE_LEVEL || moveLevelOf(build, kb) < MOVE_LEVEL) {
      unmodeled.push({ source: key, reason: `la Macchina di Bill fonde solo mosse al livello ${MOVE_LEVEL}` }); continue
    }
    if (out.length >= MAX_UNIONS) { unmodeled.push({ source: key, reason: `una Macchina di Bill per zona: al massimo ${MAX_UNIONS} Unioni` }); continue }
    used.add(ka); used.add(kb); made.add(fusion.key)
    out.push({ a, b, key, fusion })
  }
  return out
}

/**
 * Effetti e statistiche dipendono solo da Pokémon, livello, Laboratorio, strumenti, Reliquie, vitamine, mappa (meteo) e
 * obiettivo (non da mosse, livelli delle mosse, Unioni o ★): l'ottimizzatore ne valuta molte varianti con gli
 * stessi, quindi si tengono in memoria (per dati di gioco, al più STATS_CACHE_MAX voci).
 */
const STATS_CACHE_MAX = 20000
interface CachedStats { effects: ReturnType<typeof collectEffects>; stats: StatBlock | null }
const statsCache = new WeakMap<GameData, Map<string, CachedStats>>()
function effectsAndStats(build: Build, data: GameData, objective: Objective, mon: GameData['mons'][number] | undefined): CachedStats {
  let cache = statsCache.get(data)
  if (!cache) { cache = new Map(); statsCache.set(data, cache) }
  const items = Object.keys(build.items).sort().map(k => `${k}*${build.items[k]}`).join(',')
  const vits = Object.keys(build.vitamins).sort().map(k => `${k}*${build.vitamins[k]}`).join(',')
  const bl = build.blessings?.length ? JSON.stringify(build.blessings) : ''
  const mp = build.mapPicks?.length ? JSON.stringify(build.mapPicks) : ''
  const key = `${build.monKey}|${build.map ?? ''}|${build.level}|${build.labMax ? 1 : 0}|${objective}|${items}|${build.relics.join(',')}|${vits}|${bl}|${mp}`
  const hit = cache.get(key)
  if (hit) return hit
  const effects = collectEffects(build, data, objective)
  const stats = mon ? applyTypeBoost(finalizeStats(applyModGroups(baseStatsFor(build, data, mon), effects.groups)), effects.typeBoost) : null
  if (cache.size >= STATS_CACHE_MAX) cache.clear()
  const out = { effects, stats }
  cache.set(key, out)
  return out
}

function compute(build: Build, data: GameData, objective: Objective, guide: DeathGuide = KO_DEATH): Computed {
  // copie di Ditto negli strumenti (le altre letture della build le vedono così)
  build = resolveBuild(build, data)
  const ix = indexOf(data)
  const unmodeled: Unmodeled[] = []
  const mon = ix.mons.get(build.monKey)
  const { effects, stats: cachedStats } = effectsAndStats(build, data, objective, mon)
  unmodeled.push(...effects.unmodeled)
  const estimatedSources = [...effects.estimatedSources]
  const axes = { dps: 0, ehp: 0, clear: 0 }
  if (!mon || !cachedStats) return { total: sumLog(axes, objective), axes, unmodeled, estimatedSources }
  const stats = cachedStats
  const mix = build.map ? enemyMixOf(data, build.map) : null
  if (build.map && !mix) unmodeled.push({ source: build.map, reason: 'mappa sconosciuta nei dati di gioco: nemico neutro' })
  const bosses = build.map ? bossMixOf(data, build.map) ?? mix : null
  const base: DpsCtx = { typeChart: data.typeChart, monTypes: mon.types, adaptability: mon.passive === 'adaptability', tinted: mon.passive === 'tinted-lens', ...(data.archetypes ? { archetypes: data.archetypes } : {}) }
  // Meteo (weather.ts): quote della mappa, più le mosse di clima per la loro durata / ricarica (stima).
  let weather = mapWeather(data, build, mon)
  for (const { move, w } of weatherMovesOf(build.moves.map(k => ix.moves.get(k)))) {
    weather = withWeatherMove(weather, w, moveUptime(move, stats, { ...base, moveLevel: moveLevelOf(build, move.key) }))
  }
  base.weather = weather
  const mobCtx: DpsCtx = { ...base, ...(mix ? { enemyMix: mix } : {}) }
  const bossCtx: DpsCtx = { ...base, ...(bosses ? { enemyMix: bosses } : {}), dmgMul: stats.eliteDamage, single: true }
  const est = (k: string) => { if (!estimatedSources.includes(k)) estimatedSources.push(k) }
  // Miglioramenti dei livelli: a caso, contati come valore atteso (stima); senza tabella non valutati.
  const upgrades = (arch: MoveDef['arch'], k: string) => {
    if (!data.archetypes?.[arch]) unmodeled.push({ source: k, reason: 'miglioramenti dei livelli non valutati: archetipo senza lista nei dati' })
    else if (data.archetypes[arch]!.stats.length) est(k)
  }

  // Le Unioni sono fusioni: le due mosse d'origine non sparano più, spara la fusione.
  const unions = validUnions(build, data, unmodeled)
  const fused = new Set(unions.flatMap(u => [u.a.key, u.b.key]))

  let mob = 0, boss = 0, hits = 0, drain = 0, clear = 0
  const parts: MovePart[] = []
  for (const k of build.moves) {
    const m = ix.moves.get(k)
    if (!m) { unmodeled.push({ source: k, reason: 'mossa sconosciuta nei dati di gioco: non valutata' }); continue }
    if (fused.has(k)) continue
    if (m.arch === 'weather' && WEATHER_MOVES[m.key]) { est(k); continue }
    if (ARCH_UNMODELED.has(m.arch)) { unmodeled.push({ source: k, reason: ARCH_UNMODELED_REASON[m.arch] ?? 'effetto della mossa non valutato' }); continue }
    if (ARCH_DPS_ESTIMATED.has(m.arch)) est(k)
    upgrades(m.arch, k)
    // Ogni mossa al suo livello: danno e fattore di livello del gioco più i miglioramenti attesi di L − 1 livelli.
    const moveLevel = moveLevelOf(build, k)
    const d = moveDps(m, stats, { ...mobCtx, moveLevel })
    // Rimbalzi (gioco): +1 bersaglio per rimbalzo per i proiettili semplici (Proyectil e Ráfaga); stima sulle ondate
    const bounce = BOUNCE_ARCHS.has(m.arch) ? 1 + Math.max(0, stats.bounces) : 1
    if (bounce > 1) est(k)
    const c = d * stats.area * moveMods(m, moveLevel, base).area * bounce
    const b = moveDps(m, stats, { ...bossCtx, moveLevel })
    const cd = moveCooldown(m, stats, { ...base, moveLevel })
    const h = hitsPerUse(m, stats, { ...base, moveLevel }) / cd
    mob += d; clear += c; boss += b; hits += h
    parts.push({ key: k, arch: m.arch, type: m.type, cls: m.cls, status: m.status, statusChance: m.statusChance, mob: d, boss: b, clear: c, hits: h, cd, reach: moveReach(m, stats, { ...base, moveLevel }) })
    if (m.drain > 0) drain += d * m.drain
  }
  for (const u of unions) {
    const stars = Math.min(FUSION_MAX_STARS, Math.max(1, Math.floor(build.fusionStars?.[u.key] ?? 1)))
    if (data.archetypes) est(u.key)
    else unmodeled.push({ source: u.key, reason: 'miglioramenti dei livelli non valutati: archetipi assenti nei dati' })
    const d = fusionDps(u.fusion, u.a, u.b, stats, mobCtx, stars)
    const c = d * stats.area * fusionMods(u.a, u.b, stars, MOVE_LEVEL, base).area
    const b = fusionDps(u.fusion, u.a, u.b, stats, bossCtx, stars)
    const h = fusionHitsPerSec(u.fusion, u.a, u.b, stats, base, stars)
    mob += d; clear += c; boss += b; hits += h
    // le fusioni non applicano stati nel motore (stato della fusione non nei dati)
    parts.push({ key: u.key, arch: 'fusion', ...fusionTypeCls(u.fusion, u.a, u.b), status: null, statusChance: 0, mob: d, boss: b, clear: c, hits: h, cd: fusionCooldown(u.fusion, stats) })
  }

  // Effetti a runtime di strumenti e Reliquie (stati, colpi extra, per baja, salvataggi…): runtime.ts
  const rt = applyRuntime(build, data, mon, stats, parts, mobCtx, bossCtx, { objective, tier: build.difficulty ?? DEFAULT_TIER })
  for (const k of rt.estimated) est(k)
  mob = rt.mob; boss = rt.boss; clear = rt.clear

  axes.dps = boss
  const drainAll = drain + SHELL_BELL_DRAIN * (build.items['shell-bell'] ?? 0) * mob
  const sp = sustainParts(build, data, mon, stats, hits, drainAll)
  const heal = sp.heal + rt.heal + rt.sim.shieldHps
  axes.ehp = (stats.maxHp + stats.shieldMax + WINDOW_SECONDS * heal) / (damageTakenFraction(stats) * sp.incoming * effects.dmgTaken * rt.takenMul)
  // Ondate: per ogni mossa il DPS per bersaglio × la sua area (statistica × mods della mossa): più area,
  // più nemici colpiti (stima del motore).
  axes.clear = clear
  const input: PressureInput = {
    clearDps: clear, stats, heal: sp.heal + rt.heal, taken: (1 - armorReduction(stats.armor)) * sp.incoming * effects.dmgTaken * rt.takenMul,
    // contatore del gioco: danno al secondo sul bersaglio più colpito (le ondate); poi il DPS sui boss
    // (moltiplicatori dinamici contro i boss in uno stato prudente: vedi RuntimeOut.bossDyn)
    meterDps: mob * rt.bossDyn, bossDps: boss * rt.bossDyn, rt: rt.sim,
    // colpi dei boss come nel gioco: tipo del boss (limitato), armatura, modificatori del danno subito; niente schivate
    mitigate: (raw, type) => raw * (type ? incomingTypeFactor(mon.types, [{ types: [type], w: 1 }], data.typeChart) : 1)
      * (1 - armorReduction(stats.armor)) * effects.dmgTaken,
    ...guardianOf(build),
  }
  const run = simulateRun(build, data, objective, input, unmodeled)
  if (!run) return { total: sumLog(axes, objective), axes, unmodeled, estimatedSources, input }
  return { total: runScore(run, objective, CLASSIC_ZONES * (data.director?.stageSeconds ?? 1), guide), axes, unmodeled, estimatedSources, run, input }
}

/**
 * Simulazione della modalità dell'obiettivo: senza fine (Sopravvivenza), partita classica con Prórroga (KO),
 * lotte con i boss della partita classica (Speedrun). null (segnalato) senza mappa o senza i dati necessari.
 */
function simulateRun(build: Build, data: GameData, objective: Objective, input: PressureInput, unmodeled: Unmodeled[]): PressureResult | null {
  const skip = (why: string) => { unmodeled.push({ source: PRESSURE_SOURCE, reason: `${why}: punteggio senza simulazione delle ondate` }); return null }
  if (!build.map) return skip('nessuna mappa')
  if (objective === 'survival') {
    // La modalità senza fine del gioco è sempre a difficoltà Normale: il livello della build non conta.
    const tab = endlessTable(data, build.map)
    if (!tab) return skip('direttore, modalità senza fine o nemici della mappa assenti nei dati')
    unmodeled.push(...[...PRESSURE_UNMODELED, ...ENDLESS_UNMODELED, BOSS_DAMAGE_UNMODELED].map(reason => ({ source: PRESSURE_SOURCE, reason })))
    return simulateEndless(tab, input)
  }
  const tier = build.difficulty ?? DEFAULT_TIER
  const tab = pressureTable(data, build.map, tier)
  if (!tab) return skip(!difficultyOf(data, tier) ? `livello di difficoltà ${tier} assente nei dati` : 'direttore delle apparizioni o nemici della mappa assenti nei dati')
  const common = [...PRESSURE_UNMODELED, ...CLASSIC_UNMODELED, data.bossStrikes ? BOSS_HITS_UNMODELED : BOSS_DAMAGE_UNMODELED]
  if (objective === 'damage') {
    unmodeled.push(...[...common, ...KO_UNMODELED].map(reason => ({ source: PRESSURE_SOURCE, reason })))
    if (!tab.legendary || !data.overtime) unmodeled.push({ source: PRESSURE_SOURCE, reason: 'santuario o Prórroga assenti nei dati: solo i KO delle 3 zone' })
    return simulateKos(data, tab, input)
  }
  const run = simulateSpeedrun(data, tab, input)
  if (!run) return skip('lotte con i boss o guardiani della mappa assenti nei dati')
  unmodeled.push(...[...common, ...SPEED_UNMODELED].map(reason => ({ source: PRESSURE_SOURCE, reason })))
  if (!tab.legendary) unmodeled.push({ source: PRESSURE_SOURCE, reason: 'santuario assente nei dati: la corsa finisce col guardiano della zona 3' })
  return run
}

/** Sorgente degli effetti non valutati della simulazione delle ondate. */
export const PRESSURE_SOURCE = 'pressione dei nemici'
/**
 * Spareggio: margine = PS minimi lungo la partita / PS massimi (0–1), con un peso piccolo, così tra build con gli
 * stessi KO o lo stesso tempo vince quella che arriva in fondo con più vita (il modello a passi non vede i picchi
 * degli eventi del direttore, non valutati). Vale al più l'1% dei KO o del tempo.
 */
export const RUN_TIEBREAK = 0.01
/**
 * Speedrun e KO: una corsa in cui si muore prima della vittoria (o, per i KO, prima della fine della partita
 * classica) vale questo in meno, sempre sotto qualsiasi corsa completata: il personaggio deve sopravvivere.
 */
export const DEATH_PENALTY = 20

/** KO: penalità e peso della frazione sopravvissuta per una corsa in cui si muore nella partita classica. */
export interface DeathGuide { penalty: number; weight: number }
/** Il punteggio vero dei KO (lo stesso dello Speedrun). */
export const KO_DEATH: DeathGuide = { penalty: DEATH_PENALTY, weight: 1 }
/** Ricerche in più di KO e Speedrun (scelte del motore, solo per la ricerca): senza penalità per la morte, oppure molto peso a quanto si resiste. */
export const KO_SEARCH_KILLS: DeathGuide = { penalty: 0, weight: 0 }
export const KO_SEARCH_SURVIVE: DeathGuide = { penalty: KO_DEATH.penalty, weight: 5 }

/**
 * Punteggio dalla simulazione:
 * - KO (classifica «más bajas»): ln(KO). Il gioco conta i KO anche se si muore, ma il personaggio deve
 *   sopravvivere (regola del motore): morire nella partita classica vale DEATH_PENALTY in meno più ln(frazione
 *   della partita classica, `classicSec`, sopravvissuta). Morire nella Prórroga, dopo la vittoria, non è morire:
 *   si perde solo il premio (simulateKos la dà per completata).
 * - Sopravvivenza (classifica della modalità senza fine): ln(secondi sopravvissuti).
 * - Speedrun: −ln(secondi della corsa); se si muore, DEATH_PENALTY in meno più ln(frazione di corsa sopravvissuta).
 * Sempre + RUN_TIEBREAK × margine. `guide` (KO e Speedrun) cambia penalità e peso della frazione sopravvissuta
 * delle corse in cui si muore: serve solo a guidare la ricerca dell'ottimizzatore, il punteggio mostrato usa KO_DEATH.
 */
export function runScore(r: PressureResult, objective: Objective, classicSec: number, guide: DeathGuide = KO_DEATH): number {
  const ln = (x: number) => Math.log(Math.max(x, 1e-6))
  const tie = RUN_TIEBREAK * r.margin
  if (objective === 'survival') return ln(Math.max(1, r.survivedSec)) + tie
  if (objective === 'damage') {
    const kos = ln(Math.max(1, r.kos))
    return (r.completed ? kos : kos - guide.penalty + guide.weight * ln(Math.min(1, r.survivedSec / classicSec))) + tie
  }
  const run = Number.isFinite(r.runSec) ? r.runSec! : 1e9
  return (r.completed ? -ln(run) : -ln(run) - guide.penalty + guide.weight * ln(r.survivedSec / run)) + tie
}

/**
 * PS effettivi su WINDOW_SECONDS (formula del motore con le regole di recupero del gioco):
 * (PS + scudo + 60 × recupero al secondo) / (frazione di danno che arriva × tipi dei nemici × passiva).
 * `hitsPerSec` e `drainHps` sono per bersaglio.
 */
export function sustainedEhp(build: Build, data: GameData, mon: GameData['mons'][number], s: StatBlock, dmgTaken: number, hitsPerSec: number, drainHps: number): number {
  const p = sustainParts(build, data, mon, s, hitsPerSec, drainHps)
  return (s.maxHp + s.shieldMax + WINDOW_SECONDS * p.heal) / (damageTakenFraction(s) * p.incoming * dmgTaken)
}

/**
 * Recupero al secondo (rigenerazione, % dei PS dagli strumenti, robo di vita e assorbimento entro il tetto di
 * LEECH_BUDGET_PER_SEC × PS, × cure) e moltiplicatore dei tipi dei nemici della mappa sul danno subito.
 */
export function sustainParts(build: Build, data: GameData, mon: GameData['mons'][number], s: StatBlock, hitsPerSec: number, drainHps: number): { heal: number; incoming: number } {
  const leech = Math.min(LEECH_BUDGET_PER_SEC * s.maxHp,
    hitsPerSec * Math.max(0, s.lifesteal) * (LIFESTEAL_HEAL_BASE + LIFESTEAL_HEAL_PER_MAXHP * s.maxHp) + Math.max(0, drainHps))
  let pct = 0
  for (const [k, v] of Object.entries(PCT_REGEN_ITEMS)) pct += v * (build.items[k] ?? 0)
  const sustain = Math.max(0, s.healing) * (s.regen + pct * s.maxHp + leech)
  const mix = build.map ? enemyMixOf(data, build.map) : null
  const incoming = mix ? incomingTypeFactor(mon.types, mix, data.typeChart) : 1
  return { heal: sustain, incoming }
}

function sumLog(axes: { dps: number; ehp: number; clear: number }, objective: Objective): number {
  const w = OBJECTIVE_WEIGHTS[objective]
  const ln = (x: number) => Math.log(Math.max(x, 1e-6))
  return w.dps * ln(axes.dps) + w.ehp * ln(axes.ehp) + w.clear * ln(axes.clear)
}

/** Punteggio totale senza contributi: veloce, per le ricerche (Task 7). */
export function scoreTotal(build: Build, data: GameData, objective: Objective, guide: DeathGuide = KO_DEATH): number {
  return compute(build, data, objective, guide).total
}

/** Punteggio totale ed effetti non valutati, senza contributi (per l'ottimizzatore). */
export function scoreWithUnmodeled(build: Build, data: GameData, objective: Objective): { total: number; unmodeled: Unmodeled[] } {
  const c = compute(build, data, objective)
  return { total: c.total, unmodeled: c.unmodeled }
}

/** Assi (dps, ehp, clear) senza contributi. */
export function scoreAxes(build: Build, data: GameData, objective: Objective): { dps: number; ehp: number; clear: number } {
  return compute(build, data, objective).axes
}

export function evaluate(build: Build, data: GameData, objective: Objective): ScoreBreakdown {
  build = resolveBuild(build, data)
  const full = compute(build, data, objective)
  const dict = data.dict ?? {}
  const name = (es: string) => translate(es, dict).text
  const ix = indexOf(data)
  const without = (b: Build, d: GameData = data) => full.total - compute(b, d, objective).total

  const contributions: ScoreBreakdown['contributions'] = []
  for (const k of new Set(build.moves)) {
    const m = ix.moves.get(k)
    contributions.push({
      source: k, label: `Mossa: ${m ? name(m.name) : k}`,
      delta: without({ ...build, moves: build.moves.filter(x => x !== k), unions: build.unions.filter(u => !u.includes(k)) }),
    })
  }
  for (const u of build.unions) {
    const key = `${u[0]}+${u[1]}`
    const a = ix.moves.get(u[0]), b = ix.moves.get(u[1])
    let label = `Unione: ${a ? name(a.name) : u[0]} + ${b ? name(b.name) : u[1]}`
    if (a && b) label += ` → ${name(resolveFusion(a, b, data.fusions).name)}`
    contributions.push({ source: key, label, delta: without({ ...build, unions: build.unions.filter(x => x !== u) }) })
  }
  for (const [k, n] of Object.entries(build.items)) {
    if (n <= 0) continue
    const it = data.items.find(i => i.key === k)
    const { [k]: _removed, ...rest } = build.items
    contributions.push({ source: k, label: `Strumento: ${it ? name(it.name) : k}`, delta: without({ ...build, items: rest }) })
  }
  for (const k of new Set(build.relics)) {
    const r = data.relics.find(x => x.key === k)
    contributions.push({ source: k, label: `Reliquia: ${r ? name(r.name) : k}`, delta: without({ ...build, relics: build.relics.filter(x => x !== k) }) })
  }
  const mon = ix.mons.get(build.monKey)
  if (mon?.passive) {
    const p = data.passives.find(x => x.key === mon.passive)
    const noPassive: GameData = { ...data, mons: data.mons.map(m => (m.key === mon.key ? { ...m, passive: undefined } : m)) }
    contributions.push({ source: mon.passive, label: `Passiva: ${p ? name(p.name) : mon.passive}`, delta: without(build, noPassive) })
  }
  for (const key of Object.keys(build.vitamins)) {
    if (!build.vitamins[key]) continue
    const { [key]: _removed, ...rest } = build.vitamins
    const v = data.vitamins?.find(x => x.key === key)
    contributions.push({ source: `vitamin:${key}`, label: `Vitamina: ${v ? name(v.name) : key}`, delta: without({ ...build, vitamins: rest }) })
  }
  contributions.sort((x, y) => y.delta - x.delta || (x.source < y.source ? -1 : x.source > y.source ? 1 : 0))
  const econ = full.input && build.map ? economyEstimate(build, data, full.input, full.input.stats as StatBlock) : null

  return {
    total: full.total,
    axes: full.axes,
    contributions,
    unmodeled: full.unmodeled,
    neutral: effectsOf(build, data, objective).neutral,
    economy: effectsOf(build, data, objective).economy,
    ...(econ ? { econ } : {}),
    estimated: ARMOR_IS_ESTIMATED || (build.unions.length > 0 && FUSION_IS_ESTIMATED),
    estimatedSources: full.estimatedSources,
    ...(full.run ? {
      survivedSec: full.run.survivedSec, kos: full.run.kos, completed: full.run.completed, margin: full.run.margin,
      ...(full.run.runSec !== undefined && Number.isFinite(full.run.runSec) ? { runSec: full.run.runSec } : {}),
    } : {}),
  }
}

/** Stima dell'economia della build (senza contributi); null senza mappa o dati. */
export function economyOf(build: Build, data: GameData, objective: Objective): EconomyEstimate | null {
  build = resolveBuild(build, data)
  const c = compute(build, data, objective)
  return c.input && build.map ? economyEstimate(build, data, c.input, c.input.stats as StatBlock) : null
}

/** Punteggio della modalità e zone della partita dei KO con la build (fasi della build, vedi phases.ts). */
export function phaseProbe(build: Build, data: GameData, objective: Objective): { total: number; econ: EconomyParts | null } {
  build = resolveBuild(build, data)
  const c = compute(build, data, objective)
  return { total: c.total, econ: c.input && build.map ? economyParts(build, data, c.input, c.input.stats as StatBlock) : null }
}

/** Partita a fasi: KO e secondi, punteggio della modalità. */
export interface PhasedRun { total: number; run: PressureResult }

/**
 * Partita giocata con le build delle fasi (KO e Sopravvivenza): `phases` sono le build di Inizio e Metà al loro
 * livello (planPhases), la build finale `final` gioca dalla zona 3 (KO: zona 1 Inizio, zona 2 Metà, poi Fine fino
 * alla Prórroga; senza fine: i primi stageSeconds s con Inizio, i successivi con Metà, poi Fine). null per le
 * altre modalità, senza mappa o tabella, o se una fase non si valuta.
 */
export function phasedRun(final: Build, phases: readonly Build[], data: GameData, objective: Objective): PhasedRun | null {
  if ((objective !== 'damage' && objective !== 'survival') || !final.map || !data.director) return null
  const f = compute(final, data, objective)
  if (!f.input || !f.run) return null
  const inputs: PressureInput[] = []
  for (const b of phases) { const c = compute(b, data, objective); if (!c.input) return null; inputs.push(c.input) }
  const secs = data.director.stageSeconds
  let run: PressureResult
  if (objective === 'survival') {
    const tab = endlessTable(data, final.map)
    if (!tab) return null
    run = simulateEndless(tab, f.input, inputs, secs)
  } else {
    const tab = pressureTable(data, final.map, final.difficulty ?? DEFAULT_TIER)
    if (!tab) return null
    run = simulateKos(data, tab, f.input, inputs)
  }
  return { total: runScore(run, objective, CLASSIC_ZONES * secs), run }
}

/** Punteggio con la partita a fasi al posto di quella con la build finale da subito (gli altri campi restano). */
export function withPhasedRun(score: ScoreBreakdown, p: PhasedRun): ScoreBreakdown {
  return { ...score, total: p.total, survivedSec: p.run.survivedSec, kos: p.run.kos, completed: p.run.completed, margin: p.run.margin }
}

/** Livello raggiunto nella modalità senza fine con la build (Sopravvivenza dal livello della partita); null senza mappa o dati. */
export function endlessProbe(build: Build, data: GameData): { level: number; survivedSec: number } | null {
  build = resolveBuild(build, data)
  const c = compute(build, data, 'survival')
  return c.input && build.map ? endlessLevel(build, data, c.input, c.input.stats as StatBlock) : null
}

/**
 * Ingresso della simulazione delle ondate e dei boss per la build (DPS, PS, colpi dei boss, effetti a runtime) con
 * le sue statistiche e il punteggio della modalità; null senza Pokémon. Per la corsa a tratti dello Speedrun.
 */
export function pressureInputOf(build: Build, data: GameData, objective: Objective): { input: PressureInput; stats: StatBlock; total: number } | null {
  const c = compute(build, data, objective)
  return c.input ? { input: c.input, stats: c.input.stats as StatBlock, total: c.total } : null
}

/** Effetti raccolti della build (in cache con le statistiche). */
function effectsOf(build: Build, data: GameData, objective: Objective): ReturnType<typeof collectEffects> {
  return effectsAndStats(build, data, objective, indexOf(data).mons.get(build.monKey)).effects
}

/** Statistiche finali della build (base + Laboratorio + vitamine, strumenti, passiva, Reliquie), per la scheda. */
export function buildStats(build: Build, data: GameData, objective: Objective): StatBlock | null {
  build = resolveBuild(build, data)
  const mon = indexOf(data).mons.get(build.monKey)
  if (!mon) return null
  const effects = collectEffects(build, data, objective)
  return applyTypeBoost(finalizeStats(applyModGroups(baseStatsFor(build, data, mon), effects.groups)), effects.typeBoost)
}
