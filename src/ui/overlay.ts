/**
 * Overlay della build: per la fase scelta, la lista di mosse, Unioni, strumenti, Reliquie e vitamine da ottenere
 * nel gioco, con il livello o le copie consigliate. Ogni tocco segna un livello (mosse, vitamine), una ★ (Unioni)
 * o una copia (strumenti): la voce che arriva al consigliato sparisce. Livelli e copie restano anche cambiando fase:
 * la nuova fase mostra solo ciò che le manca. Le Unioni dicono se le due mosse sono al livello per la Macchina di Bill.
 */
import { MOVE_LEVEL } from '../engine/stats'
import type { BuildPhase } from '../engine/phases'
import type { Build } from '../engine/types'
import type { Names } from './names'

export type OverlayKind = 'move' | 'union' | 'item' | 'relic' | 'vitamin'
export interface OverlayEntry {
  id: string; kind: OverlayKind; label: string
  /** Livello, ★ o copie consigliate per la fase (1 per le Reliquie). */
  need: number
  /** Mosse: la mossa entra in un'Unione della fase (serve al livello massimo). */
  forUnion?: boolean
  /** Mosse: l'Unione con questa mossa arriva in una fase dopo. */
  unionLater?: boolean
  /** Unioni: id delle due mosse. */
  parts?: [string, string]
}
export interface OverlayPhase { key: string; label: string; entries: OverlayEntry[] }

/** Livello delle mosse per l'Unione: la Macchina di Bill la propone solo con le due mosse al massimo. */
export const UNION_MOVE_LEVEL = MOVE_LEVEL

export const KIND_TITLE: Record<OverlayKind, string> = {
  move: 'Mosse', union: 'Unioni', item: 'Strumenti', relic: 'Reliquie', vitamin: 'Vitamine',
}
export const KIND_ORDER: readonly OverlayKind[] = ['move', 'union', 'item', 'relic', 'vitamin']

type PhaseLike = Pick<BuildPhase, 'moves' | 'unions' | 'items' | 'relics' | 'vitamins'> & { fusionStars?: Record<string, number> }

/** Voci di una fase con il livello, le ★ o le copie consigliate. */
export function phaseEntries(p: PhaseLike, names: Names): OverlayEntry[] {
  const out: OverlayEntry[] = []
  const inUnion = new Set(p.unions.flat())
  for (const m of p.moves) {
    const forUnion = inUnion.has(m.key)
    const need = Math.max(1, forUnion ? Math.max(m.level, UNION_MOVE_LEVEL) : m.level)
    out.push({ id: `move:${m.key}`, kind: 'move', label: names.move(m.key), need, ...(forUnion ? { forUnion } : {}) })
  }
  for (const u of p.unions) {
    const k = `${u[0]}+${u[1]}`
    out.push({ id: `union:${k}`, kind: 'union', label: names.union(k), need: Math.max(1, p.fusionStars?.[k] ?? 1), parts: [`move:${u[0]}`, `move:${u[1]}`] })
  }
  for (const [k, n] of Object.entries(p.items)) if (n > 0) out.push({ id: `item:${k}`, kind: 'item', label: names.item(k), need: n })
  for (const k of p.relics) out.push({ id: `relic:${k}`, kind: 'relic', label: names.relic(k), need: 1 })
  for (const [k, n] of Object.entries(p.vitamins)) if (n > 0) out.push({ id: `vitamin:${k}`, kind: 'vitamin', label: names.vitamin(k), need: n })
  return out
}

/** Fasi dell'overlay: quelle del piano, o la sola build finale se il piano non ha fasi. */
export function overlayPhases(phases: (PhaseLike & { key: string; label: string })[], build: Build, names: Names): OverlayPhase[] {
  if (phases.length) {
    return phases.map((p, i) => {
      const later = new Set(phases.slice(i + 1).flatMap(q => q.unions.flat()).map(k => `move:${k}`))
      const entries = phaseEntries(p, names).map(e => (e.kind === 'move' && !e.forUnion && later.has(e.id) ? { ...e, unionLater: true } : e))
      return { key: p.key, label: p.label, entries }
    })
  }
  const moves = build.moves.map(key => ({ key, level: build.moveLevels?.[key] ?? MOVE_LEVEL }))
  return [{ key: 'fine', label: 'Build finale', entries: phaseEntries({ ...build, moves }, names) }]
}

/** Livelli delle due mosse di un'Unione e se bastano per la Macchina di Bill. */
export function unionReadiness(e: OverlayEntry, got: Record<string, number>) {
  const levels = (e.parts ?? []).map(id => got[id] ?? 0)
  return { levels, ready: levels.length === 2 && levels.every(l => l >= UNION_MOVE_LEVEL) }
}

/** Testo del progresso di una voce: livello, ★ o copie raggiunte sul consigliato. */
export function progressText(e: OverlayEntry, got: Record<string, number>): string {
  const n = got[e.id] ?? 0
  switch (e.kind) {
    case 'move': case 'vitamin': return `Liv. ${n}/${e.need}`
    case 'union': return e.need > 1 ? `★ ${n}/${e.need}` : ''
    case 'item': return e.need > 1 ? `${n}/${e.need}` : ''
    default: return ''
  }
}

/** Livelli, ★ o copie ancora da ottenere di una voce. */
export const remaining = (e: OverlayEntry, got: Record<string, number>) => Math.max(0, e.need - (got[e.id] ?? 0))

/** Voci di una fase ancora da ottenere. */
export const phaseLeft = (p: OverlayPhase | undefined, got: Record<string, number>) =>
  (p?.entries ?? []).filter(e => remaining(e, got) > 0).length

/**
 * Fase da mostrare seguendo la partita: la prima, da `from` in poi, con qualcosa ancora da ottenere
 * (l'ultima se sono tutte complete). L'overlay non legge il gioco: segue ciò che si segna.
 */
export function nextOpenPhase(phases: OverlayPhase[], got: Record<string, number>, from = 0): number {
  for (let i = Math.max(0, from); i < phases.length; i++) if (phaseLeft(phases[i], got) > 0) return i
  return Math.max(0, phases.length - 1)
}

/** Trasparenza dell'overlay nella pagina (1 = pieno), salvata per questo browser. */
export const OPACITY_KEY = 'bonk-builder:overlay:opacity'
export const OPACITY_MIN = 0.3
export const OPACITY_DEFAULT = 0.85
export function loadOpacity(): number {
  try {
    const v = Number(localStorage.getItem(OPACITY_KEY))
    if (localStorage.getItem(OPACITY_KEY) !== null && Number.isFinite(v)) return Math.min(1, Math.max(OPACITY_MIN, v))
  } catch { /* archiviazione non disponibile */ }
  return OPACITY_DEFAULT
}
export function saveOpacity(v: number): void {
  try { localStorage.setItem(OPACITY_KEY, String(v)) } catch { /* archiviazione non disponibile */ }
}

/** Stato salvato dell'overlay: livelli, ★ e copie raggiunte (id → numero) e fase scelta. */
export interface OverlayState { got: Record<string, number>; phase: number }

/** Chiave di salvataggio: una per Pokémon, modalità, mappa e difficoltà. */
export const overlayStorageKey = (build: Build, mode: string) =>
  `bonk-builder:overlay:${build.monKey}:${mode}:${build.map ?? '-'}:${build.difficulty ?? 0}`

export function loadOverlayState(key: string): OverlayState {
  try {
    const raw = localStorage.getItem(key)
    const v = raw ? JSON.parse(raw) as Partial<OverlayState> : null
    if (v && typeof v.got === 'object' && v.got && Number.isInteger(v.phase)) return { got: { ...v.got }, phase: v.phase! }
  } catch { /* archiviazione non disponibile: si riparte da zero */ }
  return { got: {}, phase: 0 }
}

export function saveOverlayState(key: string, s: OverlayState): void {
  try { localStorage.setItem(key, JSON.stringify(s)) } catch { /* archiviazione non disponibile */ }
}
