import { reactive, watch } from 'vue'
import { z } from 'zod'
import { buildSchema } from './build-schema'
import { applyOffer } from './engine/advisor'
import type { Offer } from './engine/advisor'
import { optimize } from './engine/optimizer'
import { planFromBuild } from './savedPlan'
import type { SavedHint } from './savedPlan'
import type { OptimizeRequest, OptimizeResult } from './engine/optimizer'
import { DEFAULT_TIER, difficultyOf } from './engine/pressure'
import { ENDGAME_LEVEL } from './engine/stats'
import type { Build, GameData, Objective } from './engine/types'

// v4: punteggi dalla simulazione delle ondate e livello di difficoltà (i piani salvati con v3 non valgono più).
export const STORAGE_KEY = 'bonk-builder:v4'
export { ENDGAME_LEVEL }

export type Screen = 'pickMon' | 'pickMode' | 'plan' | 'ranking' | 'advisor' | 'about'

/** Stato salvato in localStorage. */
export interface Persisted {
  monKey: string | null
  objective: Objective
  /** Mappa della partita (chiave di GameData.maps); null = nemico neutro. */
  map: string | null
  /** Livello di difficoltà (`tier` di GameData.difficulties); 0 = Normale, quello predefinito del gioco. */
  difficulty: number
  currentBuild: Build | null
  lastResult: OptimizeResult | null
  /** Obiettivo con cui è stato calcolato lastResult (l'utente può cambiare `objective` dopo). */
  planObjective: Objective | null
}

export interface AppState extends Persisted {
  screen: Screen
  computing: boolean
  error: string | null
  /** Il piano mostrato viene dalla build salvata con la classifica (senza ricerca: niente alternative né esclusi). */
  planFromSaved: boolean
  /** Schermata da cui si è aperto il piano (pulsante «Indietro» della build). */
  planBack: Screen
}

/**
 * Esegue l'ottimizzazione: Web Worker nel browser, chiamata diretta nei test. Con `saved` (la build salvata con la
 * classifica) non rifà la ricerca: ricava il piano da quella build (savedPlan.ts), in pochi secondi.
 */
export type Runner = (req: OptimizeRequest, saved?: Build, hint?: SavedHint) => Promise<OptimizeResult>

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** Chiamata diretta all'ottimizzatore (per i test: nel browser blocca il thread, usa createWorkerRunner). */
export const directRunner = (data: GameData): Runner => async (req, saved, hint) => (saved && planFromBuild(data, req, saved, hint)) || optimize(data, req)

/** `localStorage` se accessibile; null se l'accesso stesso lancia (navigazione privata, cookie bloccati…). */
export function browserStorage(): StorageLike | null {
  try {
    const s = globalThis.localStorage
    return s ?? null
  } catch {
    return null
  }
}

const OBJECTIVES = ['survival', 'speed', 'damage'] as const satisfies readonly Objective[]


const scoreSchema = z.object({
  total: z.number(),
  axes: z.object({ dps: z.number(), ehp: z.number(), clear: z.number() }),
  contributions: z.array(z.object({ source: z.string(), label: z.string(), delta: z.number() })),
  unmodeled: z.array(z.object({ source: z.string(), reason: z.string() })),
  // Categorie neutra e di economia (piani salvati prima del Round 7: vuote).
  neutral: z.array(z.object({ source: z.string(), reason: z.string() })).default([]),
  economy: z.array(z.object({ source: z.string(), reason: z.string() })).default([]),
  econ: z.object({
    gold: z.number(), bought: z.number(), free: z.number(), itemsNeeded: z.number(), level: z.number(), completed: z.boolean(),
    zones: z.array(z.object({
      zone: z.number(), endSec: z.number(), kills: z.number(), gold: z.number(), bought: z.number(), free: z.number(), level: z.number(),
    })).default([]),
  }).optional(),
  estimated: z.boolean(),
  estimatedSources: z.array(z.string()),
  // Simulazione delle ondate: facoltativa (piani salvati prima, o build senza mappa).
  survivedSec: z.number().optional(),
  kos: z.number().optional(),
  completed: z.boolean().optional(),
  runSec: z.number().optional(),
  margin: z.number().optional(),
  // Speedrun col farm (piani salvati prima del Round 9: assente)
  speed: z.object({
    zones: z.array(z.object({ travelSec: z.number(), wakeSec: z.number(), fightSec: z.number() })),
    sanctuarySec: z.number(), legendarySec: z.number(), level: z.number(),
  }).optional(),
})

const porygonSchema = z.object({ gain: z.string(), losses: z.array(z.string()) })
const resultSchema = z.object({
  build: buildSchema,
  steps: z.array(z.object({
    order: z.number(), kind: z.enum(['move', 'union', 'item', 'relic', 'vitamin']), key: z.string(), why: z.string(),
  })),
  score: scoreSchema,
  alternatives: z.array(z.object({ build: buildSchema, score: scoreSchema })),
  // Obbligatorio: un piano salvato senza l'elenco degli esclusi sembrerebbe completo, quindi si scarta.
  excluded: z.array(z.object({ source: z.string(), reason: z.string() })),
  // Fasi della build e livello usato (piani salvati prima del Round 8: senza fasi, livello dato).
  phases: z.array(z.object({
    key: z.enum(['inizio', 'meta', 'fine']), untilSec: z.number(), level: z.number(), monKey: z.string(),
    moves: z.array(z.object({ key: z.string(), level: z.number() })), unions: z.array(z.tuple([z.string(), z.string()])),
    fusionStars: z.record(z.string(), z.number()), items: z.record(z.string(), z.number()), relics: z.array(z.string()),
    vitamins: z.record(z.string(), z.number()), economy: z.array(z.string()), balls: z.number(), survives: z.boolean(),
    notes: z.array(z.string()),
    blessings: z.object({ keys: z.array(z.string()), count: z.number(), porygon: porygonSchema.optional() }).optional(),
    hypno: z.string().optional(),
  })).default([]),
  levelBasis: z.object({ requested: z.number(), used: z.number(), reached: z.number().nullable(), fromRun: z.boolean() }).optional(),
  // Benedizioni consigliate (piani salvati prima del Round 12: assenti)
  blessings: z.object({
    order: z.array(z.string()), count: z.number(),
    sources: z.array(z.object({ source: z.enum(['altare', 'snorlax', 'dojo', 'porygon', 'cometa', 'dominante']), count: z.number() })),
    phases: z.array(z.object({ zone: z.number(), keys: z.array(z.string()), count: z.number(), porygon: porygonSchema.optional() })),
    porygon: porygonSchema.extend({ count: z.number() }).nullable(),
    unmodeled: z.array(z.string()),
  }).nullable().default(null),
  // Elementi della mappa consigliati (piani salvati prima del Round 13: assenti)
  mapAdvice: z.object({
    choices: z.array(z.object({
      key: z.enum(['ditto', 'gengar', 'altare-maledetto', 'poke-ball-maledetta', 'fossile', 'altare-sfida', 'grido-rhydon', 'altare-potere', 'gabbia']),
      verdict: z.enum(['si', 'no', 'non-valutato']),
      zones: z.array(z.number()).optional(), items: z.array(z.string()).optional(), option: z.enum(['helix', 'dome', 'amber']).optional(), counts: z.array(z.number()).optional(),
    })),
    unmodeled: z.array(z.string()), endless: z.boolean().optional(),
  }).nullable().default(null),
})

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T

/** Il livello esiste nei dati (senza tabella delle difficoltà solo il Normale). */
const tierExists = (data: GameData, t: number): boolean => difficultyOf(data, t) !== null

/** Tiene i ★ solo delle Unioni ancora nella build e i livelli solo delle mosse ancora nella build. */
function keepStars(b: Build): Build {
  let out: Build = b
  if (b.fusionStars) {
    const keys = new Set(b.unions.map(u => `${u[0]}+${u[1]}`))
    const fusionStars = Object.fromEntries(Object.entries(b.fusionStars).filter(([k]) => keys.has(k)))
    const { fusionStars: _old, ...rest } = out
    out = Object.keys(fusionStars).length ? { ...rest, fusionStars } : rest
  }
  if (b.moveLevels) {
    const keys = new Set(b.moves)
    const moveLevels = Object.fromEntries(Object.entries(b.moveLevels).filter(([k]) => keys.has(k)))
    const { moveLevels: _old, ...rest } = out
    out = Object.keys(moveLevels).length ? { ...rest, moveLevels } : rest
  }
  return out
}

function load(storage: StorageLike | null, data: GameData): Partial<Persisted> {
  let raw: unknown
  try {
    const text = storage?.getItem(STORAGE_KEY)
    if (!text) return {}
    raw = JSON.parse(text)
  } catch {
    return {}
  }
  if (!raw || typeof raw !== 'object') return {}
  const r = raw as Record<string, unknown>
  const monExists = (k: unknown): k is string => typeof k === 'string' && data.mons.some(m => m.key === k)
  const mapExists = (k: unknown): k is string => typeof k === 'string' && (data.maps ?? []).some(m => m.key === k)
  const out: Partial<Persisted> = {}
  if (monExists(r.monKey)) out.monKey = r.monKey
  if (OBJECTIVES.includes(r.objective as Objective)) out.objective = r.objective as Objective
  if (r.map === null || mapExists(r.map)) out.map = r.map
  if (typeof r.difficulty === 'number' && tierExists(data, r.difficulty)) out.difficulty = r.difficulty
  const build = buildSchema.safeParse(r.currentBuild)
  if (build.success && monExists(build.data.monKey)) out.currentBuild = build.data as Build
  // Un piano calcolato con un'altra versione dei dati, o senza il suo obiettivo, si scarta.
  const result = resultSchema.safeParse(r.lastResult)
  const planObjective = OBJECTIVES.includes(r.planObjective as Objective) ? r.planObjective as Objective : null
  if (result.success && planObjective && r.dataVersion === data.version && monExists(result.data.build.monKey)) {
    out.lastResult = result.data as OptimizeResult
    out.planObjective = planObjective
  }
  return out
}

export interface StoreOptions { data: GameData; runner: Runner; storage?: StorageLike | null }

export function createStore({ data, runner, storage = null }: StoreOptions) {
  const state = reactive<AppState>({
    monKey: null,
    objective: 'damage',
    map: data.maps?.[0]?.key ?? null,
    difficulty: DEFAULT_TIER,
    currentBuild: null,
    lastResult: null,
    planObjective: null,
    ...load(storage, data),
    screen: 'pickMon',
    computing: false,
    error: null,
    planFromSaved: false,
    planBack: 'pickMon',
  })

  const snapshot = () => JSON.stringify({
    dataVersion: data.version,
    monKey: state.monKey,
    objective: state.objective,
    map: state.map,
    difficulty: state.difficulty,
    currentBuild: state.currentBuild,
    lastResult: state.lastResult,
    planObjective: state.planObjective,
  })
  watch(snapshot, text => {
    try {
      storage?.setItem(STORAGE_KEY, text)
    } catch {
      // Storage pieno o bloccato: l'app continua senza salvare.
    }
  })

  const editBuild = (f: (b: Build) => Build) => {
    if (state.currentBuild) state.currentBuild = f(clone(state.currentBuild))
  }

  return {
    state,
    data,
    go(screen: Screen) {
      state.screen = screen
      state.error = null
    },
    /** «Indietro» dalla build: alla schermata da cui si è aperto il piano (classifica o scelta della modalità). */
    back() {
      state.screen = state.planBack
      state.error = null
    },
    pickMon(key: string) {
      state.monKey = key
      state.screen = 'pickMode'
      state.error = null
    },
    /** Calcola il piano; con `saved` (build salvata con la classifica) lo ricava da quella build senza ricerca. */
    async calculate(saved?: Build, hint?: SavedHint) {
      if (state.computing || !state.monKey) return
      const from = state.screen
      // Build di fine partita: Pokémon cresciuto, Laboratorio al massimo (quindi anche la 4ª mossa).
      const req: OptimizeRequest = {
        monKey: state.monKey, objective: state.objective, level: ENDGAME_LEVEL, fourthSlot: true, labMax: true,
        // KO: livello dalla partita stimata (punto fisso con le bajas della build), ENDGAME_LEVEL fa da partenza
        levelFromRun: true,
        ...(state.map ? { map: state.map } : {}),
        // la modalità senza fine del gioco è sempre a difficoltà Normale
        ...(state.difficulty && state.objective !== 'survival' ? { difficulty: state.difficulty } : {}),
      }
      state.computing = true
      state.error = null
      try {
        state.lastResult = await (saved ? runner(req, saved, hint) : runner(req))
        state.planObjective = req.objective
        state.planFromSaved = 'fromSaved' in state.lastResult
        if (from !== 'plan' && from !== 'advisor') state.planBack = from
        state.screen = 'plan'
      } catch (e) {
        state.error = `Errore nel calcolo: ${e instanceof Error ? e.message : String(e)}`
      } finally {
        state.computing = false
      }
    },
    /**
     * Dalla classifica: il piano di quel Pokémon per quella mappa, modalità e difficoltà. Con la build salvata nella
     * voce (stesso Pokémon e mappa) il piano viene da quella, subito; senza, si rifà la ricerca completa.
     */
    async showBuild(monKey: string, objective: Objective, map: string | null, difficulty: number = state.difficulty, saved?: Build, hint?: SavedHint) {
      if (state.computing || !data.mons.some(m => m.key === monKey)) return
      state.monKey = monKey
      state.objective = objective
      state.map = map
      if (tierExists(data, difficulty)) state.difficulty = difficulty
      const ok = saved && saved.monKey === monKey && (saved.map ?? null) === map
      await (ok ? this.calculate(saved, hint) : this.calculate())
    },
    /** Copia la build del piano nella build attuale del Consigliere. */
    useAsCurrent() {
      if (!state.lastResult) return
      state.currentBuild = clone(state.lastResult.build)
      state.screen = 'advisor'
    },
    startEmptyBuild() {
      if (!state.monKey) return
      state.currentBuild = {
        monKey: state.monKey, level: ENDGAME_LEVEL, moves: [], unions: [], items: {}, relics: [], vitamins: {}, labMax: true,
        ...(state.map ? { map: state.map } : {}),
        ...(state.difficulty ? { difficulty: state.difficulty } : {}),
      }
    },
    removeMove(key: string) {
      editBuild(b => keepStars({ ...b, moves: b.moves.filter(m => m !== key), unions: b.unions.filter(u => !u.includes(key)) }))
    },
    removeUnion(index: number) {
      editBuild(b => keepStars({ ...b, unions: b.unions.filter((_, i) => i !== index) }))
    },
    /** Toglie una copia dello strumento. */
    removeItem(key: string) {
      editBuild(b => {
        const items = { ...b.items }
        if ((items[key] ?? 0) > 1) items[key]--
        else delete items[key]
        return { ...b, items }
      })
    },
    removeRelic(key: string) {
      editBuild(b => ({ ...b, relics: b.relics.filter(r => r !== key) }))
    },
    removeVitamin(key: string) {
      editBuild(b => {
        const vitamins = { ...b.vitamins }
        delete vitamins[key]
        return { ...b, vitamins }
      })
    },
    /** Applica un'offerta alla build attuale; false se non è disponibile. */
    takeOffer(offer: Offer): boolean {
      if (!state.currentBuild) return false
      const r = applyOffer(data, clone(state.currentBuild), offer, true)
      if ('reason' in r) return false
      state.currentBuild = r.after
      return true
    },
  }
}

export type Store = ReturnType<typeof createStore>
