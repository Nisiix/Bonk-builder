/**
 * Mosse offerte per livello (gioco, bundle parafrasato):
 * - kit del roster: la mossa alla posizione i (0–3) si offre dal livello KIT_LEVELS[i];
 * - learnset della specie e delle pre-evoluzioni: una mossa con livello d'apprendimento A si offre quando
 *   A ≤ livello × LEARN_LEVEL_PER_LEVEL + LEARN_LEVEL_BASE (le mosse del kit non passano dal learnset);
 * - Lega: i kit degli altri Pokémon della Lega che hanno un tipo in comune col giocatore (tipi della forma e delle
 *   pre-evoluzioni), solo le mosse di tipo Normale o di un tipo del giocatore, con lo stesso sblocco per posizione;
 *   la passiva «canvas» (Smeargle) toglie i due limiti di tipo.
 * Dati vecchi (senza `kit` e `learnLevels`): tutte le mosse di `learnable` disponibili da subito, nessuna della Lega.
 */
import type { GameData, Mon, PkType } from './types'

/** Livello da cui si offre la mossa del kit alla posizione i (gioco). */
export const KIT_LEVELS: readonly number[] = [0, 2, 4, 7]
/** Livelli d'apprendimento coperti per livello del giocatore e base (gioco). */
export const LEARN_LEVEL_PER_LEVEL = 2.6
export const LEARN_LEVEL_BASE = 10
/** Passiva che permette le mosse della Lega di ogni tipo (gioco). */
export const CANVAS_PASSIVE = 'canvas'

export interface LearnOpts {
  /** Lega completa (tutti i Pokémon del roster sbloccati); assente = true. */
  fullLeague?: boolean
  /**
   * Mossa iniziale scelta dal kit (gioco: va in testa al kit, le altre seguono nel loro ordine, poi lo sblocco per
   * posizione). Assente = l'ordine del kit.
   */
  kitStart?: string
}

/** Archetipi che non possono essere la mossa iniziale se non sono la prima del kit (gioco). */
export const NO_START_ARCHS: readonly string[] = ['weather', 'buff', 'trap']

/** Kit nell'ordine di sblocco con la mossa iniziale `start` (gioco). */
export function kitOrder(kit: readonly string[], start?: string): string[] {
  return !start || start === kit[0] || !kit.includes(start) ? [...kit] : [start, ...kit.filter(k => k !== start)]
}

/**
 * Scelta del motore: mossa iniziale per le mosse `moves` della build, quella del kit che altrimenti arriverebbe più
 * tardi (tra quelle che il gioco permette come iniziali); nessuna del kit = l'ordine del gioco.
 */
export function kitStartFor(data: GameData, mon: Mon, moves: readonly string[]): string | undefined {
  const kit = mon.kit ?? []
  const arch = new Map(data.moves.map(m => [m.key, m.arch as string]))
  const ok = kit.filter((k, i) => moves.includes(k) && (i === 0 || !NO_START_ARCHS.includes(arch.get(k) ?? '')))
  return ok.length ? ok[ok.length - 1] : undefined
}

/** Primo livello del giocatore a cui si offre una mossa del learnset con livello d'apprendimento `learn` (gioco). */
export function learnUnlock(learn: number): number {
  const ok = (L: number) => L * LEARN_LEVEL_PER_LEVEL + LEARN_LEVEL_BASE >= learn
  let L = Math.max(1, Math.ceil((learn - LEARN_LEVEL_BASE) / LEARN_LEVEL_PER_LEVEL))
  while (L > 1 && ok(L - 1)) L--
  while (!ok(L)) L++
  return L
}

/** Livello di sblocco della posizione `i` del kit (oltre la quarta: l'ultima). */
export const kitUnlock = (i: number): number => KIT_LEVELS[Math.min(i, KIT_LEVELS.length - 1)]!

const lineOf = (data: GameData, mon: Mon): Mon[] => {
  const out: Mon[] = [mon]
  for (let m: Mon | undefined = mon; m?.evoFrom && out.length < 6; ) {
    m = data.mons.find(x => x.key === m!.evoFrom)
    if (!m || out.includes(m)) break
    out.push(m)
  }
  return out
}

/** Tipi del giocatore per la Lega (gioco: forma attuale e pre-evoluzioni). */
export function leagueTypes(data: GameData, mon: Mon): PkType[] {
  return [...new Set(lineOf(data, mon).flatMap(m => m.types))]
}

/** Membri del roster (una voce per kit: la forma più bassa della linea che lo porta). */
const rosterCache = new WeakMap<GameData, Mon[]>()
export function rosterOf(data: GameData): Mon[] {
  let out = rosterCache.get(data)
  if (out) return out
  const byKey = new Map(data.mons.map(m => [m.key, m]))
  out = data.mons.filter(m => {
    if (!m.kit?.length) return false
    const prev = m.evoFrom ? byKey.get(m.evoFrom) : undefined
    return !(prev?.kit && prev.kit.join(',') === m.kit.join(','))
  })
  rosterCache.set(data, out)
  return out
}

/**
 * Livello minimo da cui il gioco offre ogni mossa al Pokémon `mon` (forma attuale): kit, learnset, Lega. Solo le
 * mosse presenti nei dati del gioco. Senza dati di livello (dati vecchi) tutte quelle di `learnable` al livello 1.
 */
export function moveUnlocks(data: GameData, mon: Mon, opts: LearnOpts = {}): Map<string, number> {
  const known = new Set(data.moves.map(m => m.key))
  const out = new Map<string, number>()
  const put = (k: string, lv: number) => { if (known.has(k) && !(lv >= (out.get(k) ?? Infinity))) out.set(k, lv) }
  const kit = mon.kit ?? []
  kitOrder(kit, opts.kitStart).forEach((k, i) => put(k, kitUnlock(i)))
  const gated = !!mon.kit?.length || !!mon.learnLevels
  for (const k of mon.learnable) {
    if (kit.includes(k)) continue
    const lv = mon.learnLevels?.[k]
    put(k, gated && lv !== undefined ? learnUnlock(lv) : 1)
  }
  if (opts.fullLeague !== false && mon.kit?.length) {
    const canvas = mon.passive === CANVAS_PASSIVE
    const types = leagueTypes(data, mon)
    const own = rosterOf(data).find(r => r.kit!.join(',') === mon.kit!.join(','))
    const moveType = new Map(data.moves.map(m => [m.key, m.type]))
    for (const r of rosterOf(data)) {
      if (r === own || !(canvas || r.types.some(t => types.includes(t)))) continue
      r.kit!.forEach((k, i) => {
        const t = moveType.get(k)
        if (!t || kit.includes(k) || !(canvas || t === 'normal' || types.includes(t))) return
        put(k, kitUnlock(i))
      })
    }
  }
  return out
}

/** Mosse offerte fino al livello `level` lungo la linea di `mon` (lineUnlocks), ordinate. */
export function learnableAt(data: GameData, mon: Mon, level: number, opts: LearnOpts = {}): string[] {
  return [...lineUnlocks(data, mon, opts)].filter(([, lv]) => lv <= level).map(([k]) => k).sort()
}

/** Mosse della Lega (non del Pokémon): per le note del piano. */
export function leagueOnly(data: GameData, mon: Mon, opts: LearnOpts = {}): Set<string> {
  const own = new Set([...(mon.kit ?? []), ...mon.learnable])
  return new Set([...moveUnlocks(data, mon, opts).keys()].filter(k => !own.has(k)))
}

/**
 * Livello da cui ogni mossa si offre lungo la linea di `mon` (forma finale), con le evoluzioni della partita
 * (Mon.evoLevels): la mossa di una forma più alta arriva quando c'è la forma e il suo livello di sblocco.
 */
export function lineUnlocks(data: GameData, mon: Mon, opts: LearnOpts = {}): Map<string, number> {
  const line = lineOf(data, mon).reverse()
  const evo = mon.evoLevels ?? []
  const out = new Map<string, number>()
  line.forEach((f, i) => {
    const from = i === 0 ? 0 : evo[i - 1] ?? 0
    for (const [k, lv] of moveUnlocks(data, f, opts)) {
      const at = Math.max(from, lv)
      if (!(at >= (out.get(k) ?? Infinity))) out.set(k, at)
    }
  })
  return out
}
