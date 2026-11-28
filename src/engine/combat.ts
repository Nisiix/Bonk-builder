import type { FusionDef, GameData, MoveDef, PkType, StatBlock } from './types'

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
/** I moltiplicatori delle fusioni (×2 rispetto alle due mosse, × power) sono una stima. */
export const FUSION_IS_ESTIMATED = true
/** Le due mosse di un'Unione infliggono ×1.15. */
export const UNION_DAMAGE_MULT = 1.15
/** L'eventuale bonus extra dell'Unione (dmg/cd/count/area/dur/crit/status) non ha dati: va mostrato come non valutato. */
export const UNION_BONUS_UNMODELED = 'bonus dell\'Unione non valutato'

const typesOf = (m: MoveDef): PkType[] => (m.type2 ? [m.type, m.type2] : [m.type])
const sideMatches = (ts: PkType[], side: PkType[]) => ts.some(t => side.includes(t))

/**
 * Ordine: (1) firma della coppia in qualsiasi ordine, (2) reazione tra tipi,
 * (3) fusione di tipo se le due mosse condividono un tipo, (4) glitch.
 * A parità di livello vince la prima in ordine dei dati.
 */
export function resolveFusion(a: MoveDef, b: MoveDef, fusions: FusionDef[]): FusionDef {
  const sig = fusions.find(f => f.kind === 'signature' && f.moves
    && ((f.moves[0] === a.key && f.moves[1] === b.key) || (f.moves[0] === b.key && f.moves[1] === a.key)))
  if (sig) return sig

  const ta = typesOf(a), tb = typesOf(b)
  const reaction = fusions.find(f => f.kind === 'reaction' && f.pair
    && ((sideMatches(ta, f.pair[0]) && sideMatches(tb, f.pair[1])) || (sideMatches(ta, f.pair[1]) && sideMatches(tb, f.pair[0]))))
  if (reaction) return reaction

  const shared = ta.filter(t => tb.includes(t))
  if (shared.length > 0) {
    const byType = fusions.find(f => f.kind === 'type' && shared.includes(f.type))
    if (byType) return byType
  }

  const glitch = fusions.find(f => f.kind === 'glitch')
  if (!glitch) throw new Error('Nessuna fusione glitch nei dati: impossibile risolvere la fusione')
  return glitch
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
/** Danno per uso = danno × colpi (gioco). */
const ARCH_PER_HIT: ReadonlySet<MoveDef['arch']> = new Set(['bolt', 'drain', 'homing', 'orb', 'lob', 'barrage', 'smite', 'meteor', 'strike'])
/** Danno per uso = danno, i colpi non si moltiplicano (gioco). */
const ARCH_SINGLE: ReadonlySet<MoveDef['arch']> = new Set(['dash', 'boomerang', 'wave', 'aura', 'chain', 'nova', 'spin'])
/**
 * Archetipi senza anteprima di danno nel gioco (trappole, vortici, orbite, scie, casuali): il motore
 * usa danno × colpi per uso, una stima. Clima e potenziamenti hanno danno 0.
 */
export const ARCH_DPS_ESTIMATED: ReadonlySet<MoveDef['arch']> = new Set(['trap', 'vortex', 'orbit', 'trail', 'random', 'weather', 'buff'])

const mixCache = new WeakMap<EnemyMix[], Map<string, [number, number]>>()
/** Parti dell'efficacia media sotto e sopra 1 (la seconda prende `superEffective`). */
function mixSplit(attack: PkType, mix: EnemyMix[], chart: GameData['typeChart']): [number, number] {
  let byType = mixCache.get(mix)
  if (!byType) { byType = new Map(); mixCache.set(mix, byType) }
  let v = byType.get(attack)
  if (!v) {
    let lo = 0, hi = 0
    for (const e of mix) {
      const c = typeEffectiveness(attack, e.types, chart)
      if (c > 1) hi += e.w * c
      else lo += e.w * c
    }
    v = [lo, hi]
    byType.set(attack, v)
  }
  return v
}

/**
 * DPS atteso di una mossa, con la formula dell'anteprima del gioco: danno = dmg × 1,3 × danno ×
 * classe della MOSSA × STAB × bonus di tipo; colpi = count (+ proiettili se l'archetipo li usa);
 * ricarica = max(0,12, cd / velocità d'attacco); danno per uso secondo l'archetipo (raggi e coni
 * scalano con la durata). In più il motore conta il critico atteso. Con `targetTypes` o `enemyMix`:
 * × efficacia; `superEffective` vale solo sui colpi superefficaci.
 */
export function moveDps(m: MoveDef, s: StatBlock, ctx: DpsCtx): number {
  const cls = m.cls === 'physical' ? s.physical : s.special
  const own = ctx.monTypes?.includes(m.type) || (ctx.adaptability && m.type === 'normal')
  const stab = own ? (ctx.adaptability ? STAB_ADAPTABILITY_MULT : STAB_MULT) : 1
  const real = m.dmg * MOVE_BASE_MULT * s.damage * cls * stab * (s.typeBoost[m.type] ?? 1)
  const count = Math.max(1, Math.floor(m.count + (ARCH_USES_PROJECTILES.has(m.arch) ? s.projectiles : 0)))
  const cd = Math.max(MIN_COOLDOWN, m.cd / Math.max(s.attackSpeed, 1e-6))
  const dur = m.dur * s.duration
  let use: number
  if (m.arch === 'beam') use = real * dur * (m.power >= 110 ? 1.3 : 1) / 0.09
  else if (m.arch === 'cone') use = real * dur / 0.1
  else if (ARCH_SINGLE.has(m.arch)) use = real
  else if (ARCH_PER_HIT.has(m.arch)) use = real * count
  else use = real * count // stima: ARCH_DPS_ESTIMATED
  const crit = 1 + Math.min(1, s.critChance + m.critBonus) * (s.critDamage - 1)
  let dps = use * crit / cd
  if (ctx.enemyMix) {
    const [lo, hi] = mixSplit(m.type, ctx.enemyMix, ctx.typeChart)
    dps *= lo + hi * s.superEffective
  } else if (ctx.targetTypes) {
    const chart = typeEffectiveness(m.type, ctx.targetTypes, ctx.typeChart)
    dps *= (chart > 1 ? s.superEffective : 1) * chart
  }
  return dps
}

/**
 * Moltiplicatore medio del danno SUBITO dai nemici di una mappa: ogni nemico attacca con i suoi tipi
 * (media sui due tipi) contro i tipi del Pokémon. STIMA: si assume la stessa tabella dei tipi.
 */
export const INCOMING_TYPE_IS_ESTIMATED = true
export function incomingTypeFactor(defender: PkType[], mix: EnemyMix[], chart: GameData['typeChart']): number {
  let f = 0
  for (const e of mix) {
    let sum = 0
    for (const t of e.types) sum += typeEffectiveness(t, defender, chart)
    f += e.w * (e.types.length ? sum / e.types.length : 1)
  }
  return f > 0 ? f : 1
}

/** DPS di una fusione appena creata: ×2 rispetto alle due mosse, scalato da `power` (stima). */
export function fusionDps(f: FusionDef, a: MoveDef, b: MoveDef, s: StatBlock, ctx: DpsCtx): number {
  return 2 * (moveDps(a, s, ctx) + moveDps(b, s, ctx)) * f.power
}

/** DPS di una mossa che fa parte di un'Unione. */
export function unionMoveDps(m: MoveDef, s: StatBlock, ctx: DpsCtx): number {
  return moveDps(m, s, ctx) * UNION_DAMAGE_MULT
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

export function effectiveHp(s: StatBlock, armorFn: (armor: number) => number): number {
  const taken = (1 - armorFn(s.armor)) * (1 - Math.min(s.evasion, 0.95))
  return (s.maxHp + s.shieldMax) / Math.max(taken, 1e-6)
}
