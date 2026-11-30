import { planFromBuild } from '../savedPlan'
import type { SavedHint } from '../savedPlan'
import { optimize } from './optimizer'
import type { OptimizeRequest, OptimizeResult } from './optimizer'
import type { Build, GameData } from './types'

/**
 * Il primo messaggio deve contenere `data`; il worker tiene in cache gli ultimi dati ricevuti. Con `saved` il piano
 * viene da quella build (savedPlan.ts), senza ricerca.
 */
export type WorkerRequest = { type: 'optimize'; req: OptimizeRequest; data?: GameData; saved?: Build; hint?: SavedHint }
export type WorkerResponse = { type: 'result'; result: OptimizeResult } | { type: 'error'; message: string }
export interface WorkerState { data?: GameData }

/** Gestore puro dei messaggi (testabile senza un vero Worker). Aggiorna `state.data` se il messaggio porta dati. */
export function handleMessage(msg: WorkerRequest, state: WorkerState): WorkerResponse {
  if (!msg || msg.type !== 'optimize') return { type: 'error', message: 'Messaggio sconosciuto per l\'ottimizzatore' }
  if (msg.data) state.data = msg.data
  if (!state.data) return { type: 'error', message: 'Nessun dato di gioco ricevuto: il primo messaggio deve contenere i dati di gioco' }
  try {
    return { type: 'result', result: (msg.saved && planFromBuild(state.data, msg.req, msg.saved, msg.hint)) || optimize(state.data, msg.req) }
  } catch (e) {
    return { type: 'error', message: e instanceof Error ? e.message : String(e) }
  }
}

// Collegamento al contesto del Worker (solo quando esiste: nei test in Node non c'è `postMessage` globale).
interface WorkerScope {
  postMessage?: (m: WorkerResponse) => void
  onmessage?: ((e: { data: WorkerRequest }) => void) | null
  document?: unknown
}
const scope = globalThis as unknown as WorkerScope
if (typeof scope.postMessage === 'function' && scope.document === undefined) {
  const state: WorkerState = {}
  scope.onmessage = e => scope.postMessage!(handleMessage(e.data, state))
}
