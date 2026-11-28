import type { GameData } from './engine/types'
import type { Store } from './store'

/** Ciò che l'app riceve all'avvio: dati validi con lo store, oppure l'errore di validazione. */
export type Boot =
  | { ok: true; data: GameData; store: Store; isFixture: boolean; now: Date }
  | { ok: false; error: string }
