import { gameData } from './data'
import type { GameIds } from './gameCode'

// data/game-ids.json è facoltativo (npm run game-ids): senza, il codice per il gioco non è disponibile.
const files = import.meta.glob<GameIds>('../data/game-ids.json', { eager: true, import: 'default' })
const loaded = Object.values(files)[0] ?? null

/**
 * Id del gioco per il codice build, solo se estratti dalla stessa versione dei dati dell'app: con dati di
 * un'altra versione (o di test) gli id potrebbero non corrispondere.
 */
export const gameIds: GameIds | null = loaded && gameData && loaded.version === gameData.version ? loaded : null
