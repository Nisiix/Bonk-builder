/**
 * Strumenti a caso (data/item-roll.ts): probabilità di ogni strumento in un tiro e strumenti presi attesi.
 *
 * Il premio di un tiro si prende solo se alza il punteggio (nel gioco uno strumento che non serve si vende):
 * ogni candidato ha il suo guadagno (build con una copia in più), e con più scelte si prende il migliore.
 * Nella build gli strumenti a caso sono copie attese (Build.mapPicks[].gifts): contano le statistiche e gli
 * effetti fissi dello strumento × la probabilità; gli effetti in partita degli strumenti a caso no (MAP_UNMODELED).
 */
import {
  BELOW_MIN_WEIGHT, CATEGORY_ORDER, CATEGORY_OVERRIDE, CATEGORY_WEIGHT, RAMP_LUCK_DIV, RAMP_ZONE_STEP, RARITY_BASE,
  RARITY_LUCK_POW, RARITY_RAMP, ROLL_LUCK_BONUS, STAT_CATEGORY, TYPE_ITEM_MATCH, TYPE_ITEM_OTHER, UNCOMMON_LUCK_HALF,
} from '../../data/item-roll'
import type { ItemCategory } from '../../data/item-roll'
import { TYPE_ITEMS } from '../../data/special-effects'
import type { Build, GameData, ItemDef, PkType } from './types'

const EPS = 1e-9

/** Categoria di uno strumento per il peso del tiro. */
export function itemCategory(item: ItemDef): ItemCategory {
  const fixed = CATEGORY_OVERRIDE[item.key]
  if (fixed) return fixed
  let best = -1
  for (const m of item.mods) {
    const up = m.mul === undefined ? (m.add ?? 0) > 0 : m.mul > 1
    if (!up) continue
    const i = CATEGORY_ORDER.indexOf(STAT_CATEGORY[m.stat] ?? 'util')
    if (best < 0 || i < best) best = i
  }
  return best < 0 ? 'alt' : CATEGORY_ORDER[best]!
}

/**
 * Probabilità della rarità finale di un tiro con rarità minima `min`: `has[r]` = ci sono strumenti prendibili di
 * rarità r. Un tiro sotto il minimo dà il minimo; una rarità senza strumenti scende alla prima sotto che ne ha.
 */
export function rarityOdds(luck: number, level: number, zone: number, min: number, has: readonly boolean[]): number[] {
  const F = Math.max(0, luck + ROLL_LUCK_BONUS), s = F / 100
  const c = level + F / RAMP_LUCK_DIV + (zone - 1) * RAMP_ZONE_STEP
  const ramp = (r: readonly [number, number] | null) => (r ? Math.max(0, Math.min(1, (c - r[0]) / (r[1] - r[0]))) : 1)
  const w = RARITY_BASE.map((b, r) => {
    const grow = r === 1 ? 1 + UNCOMMON_LUCK_HALF * s : (1 + s) ** RARITY_LUCK_POW[r]!
    return b * grow * ramp(RARITY_RAMP[r]!) * (r >= min ? 1 : BELOW_MIN_WEIGHT) * (has[r] ? 1 : 0)
  })
  const tot = w.reduce((a, x) => a + x, 0)
  const out = [0, 0, 0, 0, 0]
  const land = (r: number) => { let o = Math.max(min, r); while (o > 0 && !has[o]) o--; return has[o] ? o : -1 }
  if (tot <= 1e-6) { const o = land(min); if (o >= 0) out[o] = 1; return out }
  w.forEach((x, r) => { const o = land(r); if (o >= 0) out[o]! += x / tot })
  return out
}

/** Tiro: strumento → probabilità, tra quelli prendibili (copie sotto il massimo). */
export interface RollCtx { luck: number; level: number; zone: number; types: readonly PkType[] }
export function rollOdds(items: Record<string, number>, data: GameData, ctx: RollCtx, min: number): Map<string, number> {
  const cand = data.items.filter(i => (items[i.key] ?? 0) < i.max)
  const has = [0, 1, 2, 3, 4].map(r => cand.some(i => i.rarity === r))
  const odds = rarityOdds(ctx.luck, ctx.level, ctx.zone, min, has)
  const out = new Map<string, number>()
  for (let r = 0; r < 5; r++) {
    if (!(odds[r]! > EPS)) continue
    const here = cand.filter(i => i.rarity === r)
    const w = here.map(i => {
      const t = TYPE_ITEMS[i.key]
      return (t ? (ctx.types.includes(t) ? TYPE_ITEM_MATCH : TYPE_ITEM_OTHER) : 1) * CATEGORY_WEIGHT[itemCategory(i)]
    })
    const tot = w.reduce((a, x) => a + x, 0)
    here.forEach((i, j) => out.set(i.key, (out.get(i.key) ?? 0) + odds[r]! * w[j]! / tot))
  }
  return out
}

/**
 * Strumenti presi attesi da un tiro con `choices` scelte (estrazioni indipendenti): il migliore per guadagno, se
 * il guadagno è positivo (altrimenti si vende). `gain(k)`: guadagno nel punteggio con una copia in più.
 */
/** Strumenti valutati per tiro: i più probabili, fino a questa probabilità in tutto o a questo numero (il resto non si conta: prudente). */
export const ROLL_MASS = 0.95
export const ROLL_MAX_ITEMS = 24
export function takenOf(odds: Map<string, number>, gain: (k: string) => number, choices = 1): Record<string, number> {
  const top: [string, number][] = []
  let mass = 0
  for (const [k, p] of [...odds].filter(([, p]) => p > EPS).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))) {
    if (mass >= ROLL_MASS || top.length >= ROLL_MAX_ITEMS) break
    top.push([k, p]); mass += p
  }
  const list = top.map(([k, p]) => ({ k, p, g: gain(k) })).sort((a, b) => b.g - a.g || (a.k < b.k ? -1 : 1))
  const out: Record<string, number> = {}
  let above = 0
  for (const x of list) {
    if (!(x.g > EPS)) break
    // il migliore delle `choices` estrazioni è x: nessuna sopra x, non tutte sotto
    const w = (1 - above) ** choices - (1 - above - x.p) ** choices
    if (w > EPS) out[x.k] = w
    above += x.p
  }
  return out
}

/** Somma di copie attese (a + k × b). */
export function addGifts(a: Record<string, number> | undefined, b: Record<string, number>, k = 1): Record<string, number> {
  const out: Record<string, number> = { ...(a ?? {}) }
  for (const [key, w] of Object.entries(b)) if (w * k > EPS) out[key] = (out[key] ?? 0) + w * k
  return out
}

/** Copie attese degli strumenti a caso di tutti i tratti della build. */
export function giftsOf(build: Build): Record<string, number> {
  let out: Record<string, number> = {}
  for (const z of build.mapPicks ?? []) if (z.gifts) out = addGifts(out, z.gifts)
  return out
}
