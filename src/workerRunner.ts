import type { OptimizeRequest, OptimizeResult } from './engine/optimizer'
import type { WorkerRequest, WorkerResponse } from './engine/optimizer.worker'
import type { Build, GameData } from './engine/types'
import type { SavedHint } from './savedPlan'
import type { Runner } from './store'
import OptimizerWorker from './engine/optimizer.worker.ts?worker&inline'

/** La parte di `Worker` che serve al runner (sostituibile nei test). */
export interface WorkerLike {
  onmessage: ((e: { data: WorkerResponse }) => void) | null
  onerror: ((e: { message?: string }) => void) | null
  postMessage(msg: WorkerRequest): void
  terminate(): void
}

const defaultFactory = (): WorkerLike =>
  new OptimizerWorker() as unknown as WorkerLike

interface Pending { req: OptimizeRequest; saved?: Build; hint?: SavedHint; resolve: (r: OptimizeResult) => void; reject: (e: Error) => void }

/**
 * Esegue l'ottimizzazione in un Web Worker, così l'interfaccia non si blocca.
 * I dati di gioco viaggiano solo col primo messaggio (il worker li tiene in cache).
 * Il worker risponde nell'ordine dei messaggi: le richieste in attesa sono una coda.
 * Se il worker va in errore, le richieste in corso sono rifiutate e alla prossima se ne crea uno nuovo.
 */
export function createWorkerRunner(data: GameData, factory: () => WorkerLike = defaultFactory, fallback?: Runner): Runner {
  let worker: WorkerLike | null = null
  let queue: Pending[] = []
  /** Se il browser non permette i Web Worker (es. pagina in un riquadro protetto), si calcola sul thread principale. */
  let direct = false
  let answered = false

  const fail = (message: string) => {
    const pending = queue
    queue = []
    worker?.terminate()
    worker = null
    for (const p of pending) p.reject(new Error(message))
  }

  return (req: OptimizeRequest, saved?: Build, hint?: SavedHint) => new Promise<OptimizeResult>((resolve, reject) => {
    if (direct && fallback) { fallback(req, saved, hint).then(resolve, reject); return }
    let first = false
    if (!worker) {
      try {
        worker = factory()
      } catch (e) {
        if (fallback) { direct = true; fallback(req, saved, hint).then(resolve, reject); return }
        reject(new Error(`Impossibile avviare il calcolo in background: ${e instanceof Error ? e.message : String(e)}`))
        return
      }
      first = true
      worker.onmessage = e => {
        const p = queue.shift()
        answered = true
        if (!p) return
        if (e.data.type === 'result') p.resolve(e.data.result)
        else p.reject(new Error(e.data.message))
      }
      worker.onerror = e => {
        if (!answered && fallback) {
          // Il worker non è mai partito davvero (per esempio un blob: bloccato): si passa al thread principale.
          direct = true
          const pending = queue
          queue = []
          worker?.terminate()
          worker = null
          for (const p of pending) fallback(p.req, p.saved, p.hint).then(p.resolve, p.reject)
          return
        }
        fail(`Il calcolo in background si è interrotto: ${e.message || 'errore sconosciuto'}`)
      }
    }
    const extra = saved ? { saved, ...(hint ? { hint } : {}) } : {}
    queue.push({ req, ...extra, resolve, reject })
    worker.postMessage(first ? { type: 'optimize', req, data, ...extra } : { type: 'optimize', req, ...extra })
  })
}
