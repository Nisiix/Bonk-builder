/**
 * Overlay della build: per la fase scelta, la lista di mosse, Unioni, strumenti, Reliquie e vitamine da ottenere
 * nel gioco. Ogni tocco segna una voce (o una copia di uno strumento) come ottenuta; le voci complete spariscono.
 * Le voci ottenute restano tali anche cambiando fase: la nuova fase mostra solo ciò che le manca.
 */
import type { BuildPhase } from '../engine/phases'
import type { Build } from '../engine/types'
import type { Names } from './names'

export type OverlayKind = 'move' | 'union' | 'item' | 'relic' | 'vitamin'
export interface OverlayEntry { id: string; kind: OverlayKind; label: string; need: number }
export interface OverlayPhase { key: string; label: string; entries: OverlayEntry[] }

export const KIND_TITLE: Record<OverlayKind, string> = {
  move: 'Mosse', union: 'Unioni', item: 'Strumenti', relic: 'Reliquie', vitamin: 'Vitamine',
}
export const KIND_ORDER: readonly OverlayKind[] = ['move', 'union', 'item', 'relic', 'vitamin']

type PhaseLike = Pick<BuildPhase, 'moves' | 'unions' | 'items' | 'relics' | 'vitamins'>

/** Voci di una fase: solo i nomi; per gli strumenti anche le copie da prendere. */
export function phaseEntries(p: PhaseLike, names: Names): OverlayEntry[] {
  const out: OverlayEntry[] = []
  for (const m of p.moves) out.push({ id: `move:${m.key}`, kind: 'move', label: names.move(m.key), need: 1 })
  for (const u of p.unions) {
    const k = `${u[0]}+${u[1]}`
    out.push({ id: `union:${k}`, kind: 'union', label: names.union(k), need: 1 })
  }
  for (const [k, n] of Object.entries(p.items)) if (n > 0) out.push({ id: `item:${k}`, kind: 'item', label: names.item(k), need: n })
  for (const k of p.relics) out.push({ id: `relic:${k}`, kind: 'relic', label: names.relic(k), need: 1 })
  for (const [k, n] of Object.entries(p.vitamins)) if (n > 0) out.push({ id: `vitamin:${k}`, kind: 'vitamin', label: names.vitamin(k), need: 1 })
  return out
}

/** Fasi dell'overlay: quelle del piano, o la sola build finale se il piano non ha fasi. */
export function overlayPhases(phases: (PhaseLike & { key: string; label: string })[], build: Build, names: Names): OverlayPhase[] {
  if (phases.length) return phases.map(p => ({ key: p.key, label: p.label, entries: phaseEntries(p, names) }))
  const moves = build.moves.map(key => ({ key, level: 0 }))
  return [{ key: 'fine', label: 'Build finale', entries: phaseEntries({ ...build, moves }, names) }]
}

/** Copie ancora da ottenere di una voce. */
export const remaining = (e: OverlayEntry, got: Record<string, number>) => Math.max(0, e.need - (got[e.id] ?? 0))

/** Stato salvato dell'overlay: voci ottenute (id → copie) e fase scelta. */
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
