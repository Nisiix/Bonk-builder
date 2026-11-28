import type { FusionDef, GameData, MoveDef, PkType, StatBlock } from './types'

/**
 * La formula dell'armatura non è stata verificata sul gioco.
 * Se esiste docs/reference/armor.txt va portata a mano qui (il motore è puro: nessuna lettura di file).
 */
export const ARMOR_IS_ESTIMATED = true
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

/**
 * DPS atteso di una mossa. Il moltiplicatore di classe è quello della MOSSA (non il bias del mon).
 * Con `targetTypes`: × chart (prodotto sui tipi del bersaglio); `superEffective` si applica
 * solo se chart > 1 (è un bonus per i colpi super efficaci).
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
    for (const t of ctx.targetTypes) chart *= ctx.typeChart[m.type]?.[t] ?? 1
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

/** Riduzione del danno data dall'armatura, in [0, 1). Stima: vedi ARMOR_IS_ESTIMATED. */
export function armorReduction(armor: number): number {
  if (!(armor > 0)) return 0
  return armor / (armor + 100)
}

export function effectiveHp(s: StatBlock, armorFn: (armor: number) => number): number {
  const taken = (1 - armorFn(s.armor)) * (1 - Math.min(s.evasion, 0.95))
  return (s.maxHp + s.shieldMax) / Math.max(taken, 1e-6)
}
