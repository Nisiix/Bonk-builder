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

export interface DpsCtx { targetTypes?: PkType[]; typeChart: GameData['typeChart'] }

/** Valore della tabella dei tipi come lo usa il gioco (vedi TYPE_CHART_CONVERSION). */
export function typeChartMultiplier(raw: number): number {
  return TYPE_CHART_CONVERSION[raw] ?? raw
}

/**
 * DPS atteso di una mossa. Il moltiplicatore di classe è quello della MOSSA (non il bias del mon).
 * Con `targetTypes`: × chart = prodotto dei valori convertiti sui tipi del bersaglio, limitato a
 * [TYPE_CHART_MIN, TYPE_CHART_MAX]; `superEffective` si applica solo se chart > 1 (è un bonus per
 * i colpi super efficaci).
 */
export function moveDps(m: MoveDef, s: StatBlock, ctx: DpsCtx): number {
  const cls = m.cls === 'physical' ? s.physical : s.special
  const crit = 1 + s.critChance * (s.critDamage - 1)
  const hits = Math.max(1, m.count + s.projectiles)
  const cd = Math.max(m.cd, 1e-6)
  let dps = m.dmg * (m.power / 100) * s.damage * cls * crit * hits * s.attackSpeed / cd
  dps *= s.typeBoost[m.type] ?? 1
  if (ctx.targetTypes) {
    let chart = 1
    for (const t of ctx.targetTypes) {
      const raw = ctx.typeChart[m.type]?.[t]
      if (raw !== undefined) chart *= typeChartMultiplier(raw)
    }
    chart = Math.min(TYPE_CHART_MAX, Math.max(TYPE_CHART_MIN, chart))
    dps *= (chart > 1 ? s.superEffective : 1) * chart
  }
  return dps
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
