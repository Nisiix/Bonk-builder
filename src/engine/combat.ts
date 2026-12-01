import { FUSION_LEVEL, MOVE_LEVEL } from './stats'
import { weatherTypeMul, type WeatherShares } from './weather'
import type { FusionDef, GameData, MoveClass, MoveDef, PkType, StatBlock, UpgradeStat } from './types'

/**
 * La formula dell'armatura è quella del gioco: riduzione = armor / (armor + 45), al massimo 0.99999
 * (vedi armorReduction). `boolean` esplicito: se un domani tornasse una stima, la UI ha già il ramo.
 */
export const ARMOR_IS_ESTIMATED: boolean = false
/** Costante della formula dell'armatura del gioco. */
export const ARMOR_K = 45
/** Tetto della riduzione del danno (gioco). */
export const ARMOR_MAX_REDUCTION = 0.99999
/**
 * Minimo della riduzione con armatura negativa (scelta del motore, non del gioco): −4 = si subisce
 * al più 5× il danno. La formula ha una singolarità in armor = −45 (e oltre cambia segno): da
 * armor ≤ −36 in giù si usa questo minimo, così la funzione resta monotona e finita.
 */
export const ARMOR_MIN_REDUCTION = -4
/**
 * La tabella dei tipi dei dati contiene i valori grezzi 2 / 0.5 / 0: il gioco li converte prima
 * dell'uso in ×1.35 / ×0.8 / ×0.5. Altri valori (es. 1) sono usati così come sono.
 */
export const TYPE_CHART_CONVERSION: Readonly<Record<number, number>> = { 2: 1.35, 0.5: 0.8, 0: 0.5 }
/** Il prodotto sui tipi del bersaglio è limitato a [TYPE_CHART_MIN, TYPE_CHART_MAX] (gioco). */
export const TYPE_CHART_MIN = 0.4
export const TYPE_CHART_MAX = 1.8
/**
 * Le fusioni seguono la formula del gioco (anteprima della mossa e registro delle fusioni): vedi fusionDps.
 * `boolean` esplicito: la UI ha ancora il ramo "(fusione stimata)".
 */
export const FUSION_IS_ESTIMATED: boolean = false
/** Danno di base dell'archetipo `fusion` del gioco: la fusione è una mossa con dmg = 17 × power. */
export const FUSION_BASE_DMG = 17
/** Ricarica minima delle fusioni (le mosse normali: MIN_COOLDOWN). */
export const FUSION_MIN_COOLDOWN = 0.3
/** Ogni livello della mossa somma +0,08 al suo moltiplicatore di danno (mods.dmg, partenza 1). */
export const MOVE_LEVEL_DMG = 0.08
/** Fattore di livello dell'anteprima: 1 + (livello − 1) × 0,04; per le fusioni il livello conta +7. */
export const LEVEL_FACTOR_STEP = 0.04
export const FUSION_LEVEL_OFFSET = 7
/** Megacritico: danno = critDamage × (1 + 0,5 × (critDamage − 1)). */
export const MEGA_CRIT_K = 0.5

/**
 * Fusione che la Macchina di Bill offre per due mosse, come il gioco: (1) firma della coppia in qualsiasi
 * ordine, (2) reazione tra i tipi PRINCIPALI delle due mosse, (3) fusione di tipo se il tipo principale è
 * lo stesso, (4) glitch. A parità vince la prima in ordine dei dati.
 */
export function resolveFusion(a: MoveDef, b: MoveDef, fusions: FusionDef[]): FusionDef {
  const sig = fusions.find(f => f.kind === 'signature' && f.moves
    && ((f.moves[0] === a.key && f.moves[1] === b.key) || (f.moves[0] === b.key && f.moves[1] === a.key)))
  if (sig) return sig

  const side = (f: FusionDef, x: PkType, y: PkType) => !!f.pair && f.pair[0].includes(x) && f.pair[1].includes(y)
  const reaction = fusions.find(f => f.kind === 'reaction' && (side(f, a.type, b.type) || side(f, b.type, a.type)))
  if (reaction) return reaction

  if (a.type === b.type) {
    const byType = fusions.find(f => f.kind === 'type' && f.type === a.type)
    if (byType) return byType
  }

  const glitch = fusions.find(f => f.kind === 'glitch')
  if (!glitch) throw new Error('Nessuna fusione glitch nei dati: impossibile risolvere la fusione')
  return glitch
}

/**
 * Tipo e classe della fusione creata, come il gioco: la glitch usa i suoi; le altre prendono il tipo della
 * mossa "dal lato" della fusione (per le reazioni il lato `pair[0]`, per le altre il tipo della fusione) e
 * la classe delle due mosse se è la stessa, altrimenti quella della fusione. Il danno usa il primo tipo.
 * Non modellato: la classe del kit per le fusioni firma (il gioco usa l'attacco più alto della linea).
 */
export function fusionTypeCls(f: FusionDef, a: MoveDef, b: MoveDef): { type: PkType; cls: MoveClass } {
  if (f.kind === 'glitch') return { type: f.type, cls: f.cls }
  const swap = f.kind === 'reaction' && f.pair
    ? f.pair[0].includes(b.type) && !f.pair[0].includes(a.type)
    : b.type === f.type && a.type !== f.type
  return { type: swap ? b.type : a.type, cls: a.cls === b.cls ? a.cls : f.cls }
}

/** Nemici pesati (pesi normalizzati a somma 1) contro cui si calcola l'efficacia dei tipi. */
export interface EnemyMix { types: PkType[]; w: number }

export interface DpsCtx {
  targetTypes?: PkType[]
  /** Nemici di una mappa: alternativa a `targetTypes`, media pesata dell'efficacia. */
  enemyMix?: EnemyMix[]
  typeChart: GameData['typeChart']
  /** Tipi del Pokémon che attacca: le mosse dello stesso tipo prendono lo STAB. */
  monTypes?: PkType[]
  /** Passiva Adattabilità: STAB ×1,5625, anche sulle mosse Normale. */
  adaptability?: boolean
  /** Passiva Cromolente: i colpi poco efficaci (efficacia tra 0 e 1) fanno danno normale. */
  tinted?: boolean
  /** Livello delle mosse (predefinito MOVE_LEVEL, il massimo del gioco). */
  moveLevel?: number
  /** Moltiplicatore in più su tutto il danno (es. `eliteDamage` contro élite e jefes). */
  dmgMul?: number
  /**
   * Archetipi del gioco (GameData.archetypes): con la tabella si contano i miglioramenti attesi dei livelli
   * e i proiettili seguono la lista dell'archetipo; senza, nessun miglioramento (motivo in objectives.ts).
   */
  archetypes?: GameData['archetypes']
  /** Bersaglio singolo (boss): le copie delle fusioni che si ripetono vanno ad altri bersagli e non contano. */
  single?: boolean
  /** Quote di meteo della partita (weather.ts): ×1,3 / ×0,75 ai tipi favoriti / sfavoriti, come valore atteso. */
  weather?: WeatherShares
}

/** Valore della tabella dei tipi come lo usa il gioco (vedi TYPE_CHART_CONVERSION). */
export function typeChartMultiplier(raw: number): number {
  return TYPE_CHART_CONVERSION[raw] ?? raw
}

/** Efficacia (gioco): prodotto dei valori convertiti sui tipi del difensore, limitato a [MIN, MAX]. */
export function typeEffectiveness(attack: PkType, defender: PkType[], chart: GameData['typeChart']): number {
  let c = 1
  for (const t of defender) {
    const raw = chart[attack]?.[t]
    if (raw !== undefined) c *= typeChartMultiplier(raw)
  }
  return Math.min(TYPE_CHART_MAX, Math.max(TYPE_CHART_MIN, c))
}

/** Valori del gioco (anteprima delle mosse): base ×1,3, STAB ×1,25 (Adattabilità ×1,5625), ricarica minima 0,12 s. */
export const MOVE_BASE_MULT = 1.3
export const STAB_MULT = 1.25
export const STAB_ADAPTABILITY_MULT = 1.5625
export const MIN_COOLDOWN = 0.12
/** Archetipi a cui il gioco somma i proiettili (la loro lista di statistiche contiene `count`). */
export const ARCH_USES_PROJECTILES: ReadonlySet<MoveDef['arch']> = new Set([
  'bolt', 'orb', 'lob', 'barrage', 'homing', 'beam', 'orbit', 'strike', 'dash', 'chain', 'smite', 'meteor',
  'boomerang', 'trap', 'vortex', 'wave', 'drain', 'random', 'fusion',
])
/** Il gioco somma i proiettili se la lista dell'archetipo contiene `count` (senza tabella: ARCH_USES_PROJECTILES). */
const usesProjectiles = (arch: MoveDef['arch'], ctx: Pick<DpsCtx, 'archetypes'>): boolean =>
  ctx.archetypes?.[arch] ? ctx.archetypes[arch]!.stats.includes('count') : ARCH_USES_PROJECTILES.has(arch)
/** Danno per uso = danno × colpi (gioco). */
const ARCH_PER_HIT: ReadonlySet<MoveDef['arch']> = new Set(['bolt', 'drain', 'homing', 'orb', 'lob', 'barrage', 'smite', 'meteor', 'strike'])
/** Danno per uso = danno, i colpi non si moltiplicano (gioco). */
const ARCH_SINGLE: ReadonlySet<MoveDef['arch']> = new Set(['dash', 'boomerang', 'wave', 'aura', 'chain'])
/**
 * Archetipi per cui il gioco NON mostra un danno (la sua anteprima dà null): trappole, vortici, orbite e
 * scie. Il motore usa danno × colpi per uso e lo segnala come stima (estimatedSources).
 */
export const ARCH_DPS_ESTIMATED: ReadonlySet<MoveDef['arch']> = new Set(['trap', 'vortex', 'orbit', 'trail'])
/**
 * Archetipi il cui effetto non è un danno valutabile: clima (cambia il meteo), potenziamenti (bonus
 * temporanei) e mosse casuali (diventano un attacco a caso della Lega). Danno 0 e "non valutato".
 */
export const ARCH_UNMODELED: ReadonlySet<MoveDef['arch']> = new Set(['weather', 'buff', 'random'])
export const ARCH_UNMODELED_REASON: Partial<Record<MoveDef['arch'], string>> = {
  weather: 'mossa di clima: effetto sul meteo non valutato',
  buff: 'mossa di potenziamento: bonus temporaneo non valutato',
  random: 'mossa casuale: l\'attacco cambia a caso, non valutato',
}

/**
 * Miglioramenti dei livelli (gioco): a ogni livello una mossa riceve +0,08 di danno e DUE statistiche a caso
 * (senza ripetizione) dalla lista del suo archetipo (tre con rarità ≥ 1,6). Valori a rarità comune (1), come
 * per le vitamine: danno +0,22, ricarica −8%, +1 colpo/proiettile, area +15%, durata +20%, critico +5%.
 * Velocità, perforazione, rimbalzi e stato non cambiano il danno valutato.
 */
export const UPGRADE_PICKS = 2
export const UPGRADE_COMMON: Readonly<Record<'dmg' | 'cd' | 'count' | 'area' | 'dur' | 'crit', number>> = {
  dmg: 0.22, cd: 0.08, count: 1, area: 0.15, dur: 0.2, crit: 0.05,
}
/** Livello ★ massimo di una fusione (gioco; 6 con l'Estuche MT, non modellato). */
export const FUSION_MAX_STARS = 5
/** Copie delle fusioni che si ripetono (gioco): fino a 2, al 70% del danno. */
export const FUSION_REPEAT_MAX = 2
export const FUSION_REPEAT_DMG = 0.7

/** Modificatori di un'istanza di mossa (come `mods` del gioco), qui come valori attesi. */
export interface MoveMods { dmg: number; cd: number; count: number; area: number; dur: number; crit: number }
export const BASE_MODS: Readonly<MoveMods> = { dmg: 1, cd: 1, count: 0, area: 1, dur: 1, crit: 0 }

/** Probabilità che un livello migliori `stat` (2 statistiche a caso su k), 0 se non è nella lista. */
export function upgradeChance(stats: readonly UpgradeStat[] | undefined, stat: UpgradeStat): number {
  return stats?.includes(stat) ? Math.min(1, UPGRADE_PICKS / stats.length) : 0
}

/**
 * Mods ATTESI dopo `ups` livelli a rarità comune, partendo da `from`. Media dei mod (non del DPS): la
 * ricarica attesa è il prodotto delle medie, (1 − 0,08 p)^ups. Senza lista dell'archetipo: solo +0,08/livello.
 */
export function expectedMods(stats: readonly UpgradeStat[] | undefined, ups: number, from: Readonly<MoveMods> = BASE_MODS): MoveMods {
  const n = Math.max(0, ups)
  const p = (k: UpgradeStat) => upgradeChance(stats, k) * n
  return {
    dmg: from.dmg + MOVE_LEVEL_DMG * n + UPGRADE_COMMON.dmg * p('dmg'),
    cd: from.cd * (1 - UPGRADE_COMMON.cd * upgradeChance(stats, 'cd')) ** n,
    count: from.count + UPGRADE_COMMON.count * p('count'),
    area: from.area + UPGRADE_COMMON.area * p('area'),
    dur: from.dur + UPGRADE_COMMON.dur * p('dur'),
    crit: from.crit + UPGRADE_COMMON.crit * p('crit'),
  }
}

/** Mods di una fusione dalle mosse d'origine (gioco): danno, area e durata a + b − 1, ricarica a × b, colpi e critico a + b. */
export function mergeMods(a: Readonly<MoveMods>, b: Readonly<MoveMods>): MoveMods {
  return { dmg: a.dmg + b.dmg - 1, cd: a.cd * b.cd, count: a.count + b.count, area: a.area + b.area - 1, dur: a.dur + b.dur - 1, crit: a.crit + b.crit }
}

/** Mods attesi di una mossa al livello `level` (livelli − 1 miglioramenti). */
export const moveMods = (m: MoveDef, level: number, ctx: Pick<DpsCtx, 'archetypes'>): MoveMods =>
  expectedMods(ctx.archetypes?.[m.arch]?.stats, level - 1)

/** Mods attesi di una fusione a ★`stars` creata da `a` e `b` al livello `level`. */
export function fusionMods(a: MoveDef, b: MoveDef, stars: number, level: number, ctx: Pick<DpsCtx, 'archetypes'>): MoveMods {
  return expectedMods(ctx.archetypes?.fusion?.stats, stars - 1, mergeMods(moveMods(a, level, ctx), moveMods(b, level, ctx)))
}

/** Distribuzione di una somma di binomiali (prove, probabilità): pmf indicizzata dal valore. */
function binomialSum(parts: { n: number; p: number }[]): number[] {
  let pmf = [1]
  for (const { n, p } of parts) {
    for (let i = 0; i < n; i++) {
      const next = new Array<number>(pmf.length + 1).fill(0)
      pmf.forEach((q, k) => { next[k] += q * (1 - p); next[k + 1] += q * p })
      pmf = next
    }
  }
  return pmf
}

/**
 * Copie attese di una fusione che si ripete (gioco): min(2, floor(colpi in più + proiettili)), dove i colpi in
 * più sono la somma dei miglioramenti `count` (a caso) delle due mosse d'origine e dei ★ della fusione.
 */
export function expectedRepeatCopies(a: MoveDef, b: MoveDef, stars: number, level: number, s: StatBlock, ctx: Pick<DpsCtx, 'archetypes'>): number {
  const arch = ctx.archetypes
  const parts = [
    { n: Math.max(0, level - 1), p: upgradeChance(arch?.[a.arch]?.stats, 'count') },
    { n: Math.max(0, level - 1), p: upgradeChance(arch?.[b.arch]?.stats, 'count') },
    { n: Math.max(0, stars - 1), p: upgradeChance(arch?.fusion?.stats, 'count') },
  ]
  const base = Math.floor(Math.max(0, s.projectiles))
  return binomialSum(parts).reduce((acc, q, k) => acc + q * Math.min(FUSION_REPEAT_MAX, (k * UPGRADE_COMMON.count) + base), 0)
}

/** Moltiplicatore di danno della mossa per livello (mods.dmg senza i miglioramenti scelti). */
export const moveLevelDmg = (level: number): number => 1 + MOVE_LEVEL_DMG * (level - 1)
/** Fattore di livello dell'anteprima del gioco (per le fusioni il livello conta FUSION_LEVEL_OFFSET in più). */
export const levelFactor = (level: number, fusion = false): number => 1 + ((fusion ? level + FUSION_LEVEL_OFFSET : level) - 1) * LEVEL_FACTOR_STEP
/**
 * Compensazione del gioco per le fusioni: il raggio cresce come 1,25 × area^0,9 fino a 3,4, oltre il danno
 * sale come (raggio / 3,4)^0,7; sotto 0,3 s di ricarica il danno sale come 0,3 / max(0,12, ricarica).
 */
export function fusionAreaCdFactor(area: number, cd: number): number {
  const r = 1.25 * (Math.max(0.3, area) || 1) ** 0.9
  return (r > 3.4 ? (r / 3.4) ** 0.7 : 1) * (cd < FUSION_MIN_COOLDOWN ? FUSION_MIN_COOLDOWN / Math.max(MIN_COOLDOWN, cd) : 1)
}

/**
 * Moltiplicatore atteso di critico e megacritico (gioco): probabilità e = critico + megacritico + bonus della
 * mossa; si critica con min(1, e), si megacritica con min(1, e − 1) e il megacritico vale
 * critDamage × (1 + 0,5 × (critDamage − 1)).
 */
export function critFactor(s: StatBlock, critBonus = 0): number {
  const e = s.critChance + s.megaCrit + critBonus
  const p = Math.min(1, Math.max(0, e)), q = Math.min(1, Math.max(0, e - 1))
  const mega = s.critDamage * (1 + MEGA_CRIT_K * (s.critDamage - 1))
  return 1 + (p - q) * (s.critDamage - 1) + q * (mega - 1)
}

// Cache per tabella dei tipi e per elenco di nemici (entrambi immutabili): la stessa mix con un'altra tabella non riusa i valori.
const mixCache = new WeakMap<GameData['typeChart'], WeakMap<EnemyMix[], Map<string, [number, number]>>>()
/** Parti dell'efficacia media sotto e sopra 1 (la seconda prende `superEffective`). */
function mixSplit(attack: PkType, mix: EnemyMix[], chart: GameData['typeChart'], tinted = false): [number, number] {
  let byMix = mixCache.get(chart)
  if (!byMix) { byMix = new WeakMap(); mixCache.set(chart, byMix) }
  let byType = byMix.get(mix)
  if (!byType) { byType = new Map(); byMix.set(mix, byType) }
  const key = tinted ? `${attack}!` : attack
  let v = byType.get(key)
  if (!v) {
    let lo = 0, hi = 0
    for (const e of mix) {
      const raw = typeEffectiveness(attack, e.types, chart)
      const c = tinted && raw > 0 && raw < 1 ? 1 : raw
      if (c > 1) hi += e.w * c
      else lo += e.w * c
    }
    v = [lo, hi]
    byType.set(key, v)
  }
  return v
}

/**
 * Efficacia del tipo d'attacco contro i bersagli del contesto (con `superEffective` sui colpi superefficaci), per
 * il moltiplicatore atteso del meteo sul tipo (gioco: si applica a tutti i colpi del giocatore).
 */
function effectiveness(type: PkType, s: StatBlock, ctx: DpsCtx): number {
  return chartEffectiveness(type, s, ctx) * (ctx.weather ? weatherTypeMul(ctx.weather, type) : 1)
}

function chartEffectiveness(type: PkType, s: StatBlock, ctx: DpsCtx): number {
  if (ctx.enemyMix) {
    const [lo, hi] = mixSplit(type, ctx.enemyMix, ctx.typeChart, ctx.tinted)
    return lo + hi * s.superEffective
  }
  if (ctx.targetTypes) {
    const raw = typeEffectiveness(type, ctx.targetTypes, ctx.typeChart)
    const chart = ctx.tinted && raw > 0 && raw < 1 ? 1 : raw
    return (chart > 1 ? s.superEffective : 1) * chart
  }
  return 1
}

const stabOf = (type: PkType, ctx: DpsCtx) => {
  const own = ctx.monTypes?.includes(type) || (ctx.adaptability && type === 'normal')
  return own ? (ctx.adaptability ? STAB_ADAPTABILITY_MULT : STAB_MULT) : 1
}

/** Forma di una mossa nella build: danno per colpo, colpi, durata, ricarica e critico in più (gioco, con i mods attesi). */
interface Shape { real: number; count: number; dur: number; cd: number; crit: number }
function moveShape(m: MoveDef, s: StatBlock, ctx: DpsCtx): Shape {
  const level = ctx.moveLevel ?? MOVE_LEVEL
  const mods = moveMods(m, level, ctx)
  const cls = m.cls === 'physical' ? s.physical : s.special
  const real = m.dmg * MOVE_BASE_MULT * mods.dmg * levelFactor(level) * s.damage * cls * stabOf(m.type, ctx) * (s.typeBoost[m.type] ?? 1)
  // mods.count è intero nel gioco: floor(count + mods.count + proiettili) = floor(count + proiettili) + mods.count
  const count = Math.max(1, Math.floor(m.count + (usesProjectiles(m.arch, ctx) ? s.projectiles : 0)) + mods.count)
  return { real, count, dur: m.dur * mods.dur * s.duration, cd: Math.max(MIN_COOLDOWN, m.cd * mods.cd / Math.max(s.attackSpeed, 1e-6)), crit: m.critBonus + mods.crit }
}

/** Raggio di mira delle mosse a bersaglio (gioco: 13–16 m secondo l'archetipo, Teledirigido 20). */
export const AIM_RANGE: Readonly<Partial<Record<MoveDef['arch'], number>>> = {
  bolt: 16, drain: 16, orb: 16, boomerang: 16, barrage: 16, homing: 20, wave: 14, smite: 14, meteor: 14, chain: 14,
  vortex: 14, lob: 14, dash: 13, beam: 15,
}
/** Mosse intorno a te: il raggio è l'area. */
const AROUND: ReadonlySet<MoveDef['arch']> = new Set(['nova', 'spin', 'aura', 'orbit', 'cone', 'trail', 'trap'])
/**
 * Portata di una mossa (m), per gli effetti che dipendono dalla distanza dei nemici (stima del motore): proiettili e
 * onde fin dove arrivano (velocità × durata, come l'anteprima del gioco) entro il raggio di mira; colpi sul
 * bersaglio entro il raggio di mira; Golpe entro max(6, area + 3) (gioco); mosse intorno a te, l'area.
 */
export function moveReach(m: MoveDef, s: StatBlock, ctx: Pick<DpsCtx, 'archetypes' | 'moveLevel'> = {}): number {
  const mods = moveMods(m, ctx.moveLevel ?? MOVE_LEVEL, ctx)
  const area = m.area * mods.area * Math.max(0, s.area)
  if (m.arch === 'strike') return Math.max(6, area + 3)
  if (AROUND.has(m.arch)) return Math.max(0.5, area)
  const aim = AIM_RANGE[m.arch] ?? 14
  if (m.arch === 'bolt' || m.arch === 'drain' || m.arch === 'orb' || m.arch === 'boomerang' || m.arch === 'barrage' || m.arch === 'homing' || m.arch === 'wave') {
    const travel = m.speed * Math.max(0, s.projSpeed) * m.dur * mods.dur * Math.max(0, s.duration)
    return travel > 0 ? Math.min(aim, travel) : aim
  }
  return aim
}

/** Colpi per uso (anteprima del gioco), per il robo di vita. Clima, potenziamenti e casuali: 0. */
export function hitsPerUse(m: MoveDef, s: StatBlock, ctx: Pick<DpsCtx, 'archetypes' | 'moveLevel'> = {}): number {
  if (ARCH_UNMODELED.has(m.arch) || m.dmg <= 0) return 0
  const { count, dur } = moveShape(m, s, { typeChart: {} as GameData['typeChart'], ...ctx })
  if (m.arch === 'beam') return dur / 0.09
  if (m.arch === 'cone') return dur / 0.1
  if (m.arch === 'nova' || m.arch === 'spin') return Math.max(1, m.pulses ?? 1)
  if (ARCH_SINGLE.has(m.arch)) return 1
  return count
}

/** Ricarica effettiva di una mossa: max(0,12, cd × mods.cd / velocità d'attacco). */
export const moveCooldown = (m: MoveDef, s: StatBlock, ctx: Pick<DpsCtx, 'archetypes' | 'moveLevel'> = {}): number =>
  moveShape(m, s, { typeChart: {} as GameData['typeChart'], ...ctx }).cd

/**
 * DPS atteso di una mossa, con la formula dell'anteprima del gioco: danno = dmg × 1,3 × mods.dmg × fattore di
 * livello × danno × classe della MOSSA × STAB × bonus di tipo; colpi = count + mods.count (+ proiettili se la
 * lista dell'archetipo ha `count`); ricarica = max(0,12, cd × mods.cd / velocità d'attacco); danno per uso
 * secondo l'archetipo (raggi e coni scalano con la durata, nova e trottola con gli impulsi). In più il motore
 * conta critico e megacritico attesi. Con `targetTypes` o `enemyMix`: × efficacia; `superEffective` vale solo
 * sui colpi superefficaci.
 *
 * Livello: le mosse sono al livello massimo (MOVE_LEVEL). I miglioramenti dei livelli sono a caso: si usano i
 * mods ATTESI a rarità comune (expectedMods), e la mossa è segnalata come stima in objectives.ts.
 */
export function moveDps(m: MoveDef, s: StatBlock, ctx: DpsCtx): number {
  if (ARCH_UNMODELED.has(m.arch)) return 0
  const { real, count, dur, cd, crit } = moveShape(m, s, ctx)
  const pulses = m.pulses ?? 1
  let use: number
  if (m.arch === 'beam') use = real * dur * (m.power >= 110 ? 1.3 : 1) / 0.09
  else if (m.arch === 'cone') use = real * dur / 0.1
  else if (m.arch === 'nova' || m.arch === 'spin') use = pulses > 1 ? real * 0.4 * pulses : real
  else if (ARCH_SINGLE.has(m.arch)) use = real
  else if (ARCH_PER_HIT.has(m.arch)) use = real * count
  else use = real * count // stima per ARCH_DPS_ESTIMATED (il gioco non mostra un danno)
  return use * critFactor(s, crit) / cd * effectiveness(m.type, s, ctx) * (ctx.dmgMul ?? 1)
}

/** Ricarica effettiva di una fusione: max(0,3, cd × mods.cd / velocità d'attacco). */
export function fusionCooldown(f: FusionDef, s: StatBlock, mods: Readonly<MoveMods> = BASE_MODS): number {
  return Math.max(FUSION_MIN_COOLDOWN, f.cd * mods.cd / Math.max(s.attackSpeed, 1e-6))
}

/**
 * DPS di una fusione, con la formula del gioco: la fusione è una mossa a sé (le due mosse d'origine vengono
 * tolte), con dmg = 17 × power, i suoi tipo e classe (fusionTypeCls), STAB e bonus di tipo sul suo tipo,
 * ricarica max(0,3, cd × mods.cd / velocità d'attacco) e danno per uso = danno × colpi (`hits`). I mods sono
 * quelli sommati delle due mosse d'origine al livello massimo (mergeMods) più i ★ della fusione (ogni ★:
 * +0,08 di danno e due miglioramenti dalla lista dell'archetipo `fusion`); fattore di livello con +7. In più
 * la compensazione di area e ricarica (fusionAreaCdFactor) e il critico atteso. Fusioni che si ripetono:
 * fino a 2 copie al 70% verso ALTRI bersagli, contate solo contro più nemici (non con `ctx.single`).
 * Non contati: i livelli oltre ★5 (Estuche MT).
 */
/** Quota di tempo in cui l'effetto di una mossa resta attivo (durata / ricarica, al più 1): mosse di clima e potenziamenti. */
export function moveUptime(m: MoveDef, s: StatBlock, ctx: DpsCtx): number {
  const sh = moveShape(m, s, ctx)
  return sh.cd > 0 ? Math.min(1, sh.dur / sh.cd) : 1
}

export function fusionDps(f: FusionDef, a: MoveDef, b: MoveDef, s: StatBlock, ctx: DpsCtx, stars = FUSION_LEVEL): number {
  const { type, cls } = fusionTypeCls(f, a, b)
  const level = ctx.moveLevel ?? MOVE_LEVEL
  const st = Math.min(FUSION_MAX_STARS, Math.max(1, stars))
  const mods = fusionMods(a, b, st, level, ctx)
  const cdRaw = f.cd * mods.cd / Math.max(s.attackSpeed, 1e-6)
  const real = FUSION_BASE_DMG * f.power * MOVE_BASE_MULT * mods.dmg * levelFactor(st, true) * fusionAreaCdFactor(s.area * mods.area, cdRaw)
    * s.damage * (cls === 'physical' ? s.physical : s.special) * stabOf(type, ctx) * (s.typeBoost[type] ?? 1)
  const copies = f.repeats && !ctx.single ? FUSION_REPEAT_DMG * expectedRepeatCopies(a, b, st, level, s, ctx) : 0
  return real * f.hits * (1 + copies) * critFactor(s, mods.crit) / fusionCooldown(f, s, mods) * effectiveness(type, s, ctx) * (ctx.dmgMul ?? 1)
}

/** Colpi al secondo di una fusione (con le copie se si ripete), per il robo di vita. */
export function fusionHitsPerSec(f: FusionDef, a: MoveDef, b: MoveDef, s: StatBlock, ctx: Pick<DpsCtx, 'archetypes' | 'moveLevel' | 'single'>, stars = FUSION_LEVEL): number {
  const level = ctx.moveLevel ?? MOVE_LEVEL
  const st = Math.min(FUSION_MAX_STARS, Math.max(1, stars))
  const mods = fusionMods(a, b, st, level, ctx)
  const copies = f.repeats && !ctx.single ? expectedRepeatCopies(a, b, st, level, s, ctx) : 0
  return f.hits * (1 + copies) / fusionCooldown(f, s, mods)
}

/**
 * Moltiplicatore medio del danno SUBITO dai nemici di una mappa (gioco): ogni nemico colpisce con il suo
 * PRIMO tipo; l'efficacia contro i tipi del Pokémon è limitata a [0,5; 1,6].
 */
export const INCOMING_TYPE_IS_ESTIMATED: boolean = false
export const INCOMING_MIN = 0.5
export const INCOMING_MAX = 1.6
export function incomingTypeFactor(defender: PkType[], mix: EnemyMix[], chart: GameData['typeChart']): number {
  let f = 0
  for (const e of mix) {
    const t = e.types[0]
    f += e.w * (t ? Math.min(INCOMING_MAX, Math.max(INCOMING_MIN, typeEffectiveness(t, defender, chart))) : 1)
  }
  return f > 0 ? f : 1
}

/**
 * Riduzione del danno data dall'armatura (formula del gioco): armor / (armor + 45), al massimo
 * ARMOR_MAX_REDUCTION. Con armatura negativa la riduzione è negativa (si subisce più danno),
 * limitata in basso da ARMOR_MIN_REDUCTION (anche oltre la singolarità in −45). NaN → 0.
 */
export function armorReduction(armor: number): number {
  if (Number.isNaN(armor)) return 0
  if (armor <= -ARMOR_K) return ARMOR_MIN_REDUCTION
  if (armor === Infinity) return ARMOR_MAX_REDUCTION
  return Math.min(ARMOR_MAX_REDUCTION, Math.max(ARMOR_MIN_REDUCTION, armor / (armor + ARMOR_K)))
}

/** Frazione del danno che arriva: (1 − riduzione dell'armatura) × (1 − elusione). */
export function damageTakenFraction(s: StatBlock, armorFn: (armor: number) => number = armorReduction): number {
  return Math.max((1 - armorFn(s.armor)) * (1 - Math.min(s.evasion, 0.95)), 1e-6)
}

/** PS effettivi senza recupero: (PS + scudo) / frazione di danno che arriva. */
export function effectiveHp(s: StatBlock, armorFn: (armor: number) => number): number {
  return (s.maxHp + s.shieldMax) / damageTakenFraction(s, armorFn)
}

/**
 * Danno atteso di un colpo extra NON fisso (effetti di strumenti e Reliquie che passano per il colpo del gioco):
 * valore × danno × classe × STAB × bonus di tipo × efficacia × critico atteso × `dmgMul`. Senza i mods di una
 * mossa (non ne ha). `value` è già il valore base dell'effetto (con la sua crescita col livello).
 */
export function extraHit(value: number, type: PkType, cls: MoveClass, s: StatBlock, ctx: DpsCtx): number {
  const c = cls === 'physical' ? s.physical : s.special
  return value * s.damage * c * stabOf(type, ctx) * (s.typeBoost[type] ?? 1) * effectiveness(type, s, ctx) * critFactor(s) * (ctx.dmgMul ?? 1)
}
