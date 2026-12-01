/**
 * Meteo della partita (gioco v0.10.45, parafrasato):
 * - all'inizio di ogni zona il meteo di base si pesca a caso dalla lista della mappa (`MapDef.weather`, i doppioni
 *   contano due volte); il santuario, la Torre e il Boss Rush sono sempre sereni;
 * - le passive che «invocano» un meteo permanente lo fissano per tutta la partita; Politoed tiene sempre la pioggia
 *   (fuori dal santuario);
 * - le mosse di clima portano il loro meteo per la durata della mossa, poi torna quello di base;
 * - col meteo, i colpi dei tipi favoriti fanno ×1,3 e quelli sfavoriti ×0,75 (tutti i colpi del giocatore).
 *
 * Il motore usa il valore atteso: la quota di tempo con ciascun meteo (`WeatherShares`, somma 1). Il santuario
 * (sereno) non è separato: conta col meteo medio della mappa.
 */
import type { Build, GameData, Mod, Mon, MoveDef, PkType } from './types'

export type WeatherKey = 'clear' | 'rain' | 'sun' | 'sand' | 'hail' | 'fog' | 'ash'
export type WeatherShares = Partial<Record<WeatherKey, number>>

/** Tipi favoriti e sfavoriti da ogni meteo (gioco). */
export const WEATHER_TYPES: Readonly<Record<WeatherKey, { boost: readonly PkType[]; nerf: readonly PkType[] }>> = {
  clear: { boost: [], nerf: [] },
  rain: { boost: ['water', 'electric'], nerf: ['fire'] },
  sun: { boost: ['fire', 'grass'], nerf: ['water'] },
  sand: { boost: ['rock', 'ground', 'steel'], nerf: [] },
  hail: { boost: ['ice'], nerf: [] },
  fog: { boost: ['ghost', 'dark'], nerf: [] },
  ash: { boost: ['fire', 'dragon'], nerf: ['ice'] },
}
export const WEATHER_BOOST = 1.3
export const WEATHER_NERF = 0.75

/** Mosse di clima e il meteo che portano (gioco). */
export const WEATHER_MOVES: Readonly<Record<string, WeatherKey>> = {
  'rain-dance': 'rain', 'sunny-day': 'sun', sandstorm: 'sand', hail: 'hail', snowscape: 'hail',
}
/** Passive col meteo permanente (gioco). */
export const FORCED_WEATHER: Readonly<Record<string, WeatherKey>> = {
  drizzle: 'rain', drought: 'sun', 'sand-stream': 'sand', 'snow-warning': 'hail',
}
/** Specie che tiene sempre la pioggia (gioco: Politoed). */
export const RAIN_KEEPER = 'politoed'

const isWeather = (w: string): w is WeatherKey => w in WEATHER_TYPES

/** Quote di meteo della partita sulla mappa della build, senza le mosse di clima. Senza mappa: sereno. */
export function mapWeather(data: GameData, build: Pick<Build, 'map'>, mon: Pick<Mon, 'key' | 'passive'> | undefined): WeatherShares {
  const forced = (mon?.passive ? FORCED_WEATHER[mon.passive] : undefined) ?? (mon?.key === RAIN_KEEPER ? 'rain' : undefined)
  if (forced) return { [forced]: 1 }
  const pool = (build.map ? data.maps?.find(m => m.key === build.map)?.weather ?? [] : []).filter(isWeather)
  if (!pool.length) return { clear: 1 }
  const out: WeatherShares = {}
  for (const w of pool) out[w] = (out[w] ?? 0) + 1 / pool.length
  return out
}

/** Una mossa di clima attiva per una quota `uptime` del tempo: il resto resta col meteo di base. */
export function withWeatherMove(sh: WeatherShares, w: WeatherKey, uptime: number): WeatherShares {
  const u = Math.min(1, Math.max(0, uptime))
  if (u <= 0) return sh
  const out: WeatherShares = {}
  for (const [k, v] of Object.entries(sh) as [WeatherKey, number][]) out[k] = v * (1 - u)
  out[w] = (out[w] ?? 0) + u
  return out
}

/** Quota di tempo con il meteo `w` (o con uno qualsiasi dei meteo dati). */
export const shareOf = (sh: WeatherShares, ...w: WeatherKey[]): number => w.reduce((a, k) => a + (sh[k] ?? 0), 0)

/** Moltiplicatore atteso del danno di un colpo di tipo `t` col meteo. */
export function weatherTypeMul(sh: WeatherShares, t: PkType): number {
  let m = 0
  for (const [k, v] of Object.entries(sh) as [WeatherKey, number][]) {
    const d = WEATHER_TYPES[k]
    m += v * (d.boost.includes(t) ? WEATHER_BOOST : d.nerf.includes(t) ? WEATHER_NERF : 1)
  }
  return m
}

/** Un moltiplicatore che vale col meteo: valore atteso 1 + quota × (k − 1). */
export const expectedMul = (share: number, k: number): number => 1 + share * (k - 1)

/** Mosse di clima della build (la prima per meteo). */
export const weatherMovesOf = (moves: readonly (MoveDef | undefined)[]): { move: MoveDef; w: WeatherKey }[] => {
  const out: { move: MoveDef; w: WeatherKey }[] = []
  for (const m of moves) {
    const w = m && m.arch === 'weather' ? WEATHER_MOVES[m.key] : undefined
    if (m && w && !out.some(o => o.w === w)) out.push({ move: m, w })
  }
  return out
}

/** Un mod che vale col meteo, come valore atteso sulla quota `share`: mul → 1 + quota × (mul − 1), add → add × quota. */
export const scaleMod = (m: Mod, share: number): Mod =>
  m.mul !== undefined ? { ...m, mul: expectedMul(share, m.mul) } : { ...m, add: (m.add ?? 0) * share }

/** Velocità col meteo delle passive (gioco: ×1,3 alla corsa col loro meteo). */
const RUSH: Readonly<Record<string, WeatherKey>> = { 'swift-swim': 'rain', chlorophyll: 'sun', 'sand-rush': 'sand', 'slush-rush': 'hail' }

/**
 * Mod in più della passiva col meteo (valore atteso sulle quote della mappa; le mosse di clima non entrano nelle
 * statistiche): corsa ×1,3 (contata come velocità di movimento), Surcabarras +25% velocità con la pioggia,
 * Protosíntesis ×1,15 danno col sole, raffiche di Algodón (+30% velocità 3 s ogni 10 s).
 */
export function weatherPassiveMods(passive: string, sh: WeatherShares): Mod[] {
  const out: Mod[] = []
  const add = (m: Mod, share: number) => { if (share > 0) out.push(scaleMod(m, share)) }
  const rush = RUSH[passive]
  if (rush) add({ stat: 'moveSpeed', mul: 1.3 }, shareOf(sh, rush))
  if (passive === 'wave-rider') add({ stat: 'moveSpeed', mul: 1.25 }, shareOf(sh, 'rain'))
  if (passive === 'protosynthesis') add({ stat: 'damage', mul: 1.15 }, shareOf(sh, 'sun'))
  if (passive === 'cotton-drift') add({ stat: 'moveSpeed', mul: 1.3 }, 3 / 10)
  return out
}
