/**
 * Riconoscitori di forma per i dati e le funzioni dei bundle del gioco.
 * Non dipendono dai nomi minificati delle esportazioni: controllano chiavi obbligatorie e tipi.
 */
import { PK_TYPES, MOVE_ARCHS, MOVE_CLASSES, FUSION_KINDS, UPGRADE_STATS } from '../../src/engine/schema'
import type { BaseStats, PkType } from '../../src/engine/types'

type Obj = Record<string, unknown>

export const isObj = (x: unknown): x is Obj =>
  typeof x === 'object' && x !== null && !Array.isArray(x) && !(x instanceof Map) && !(x instanceof Set)
const isStr = (x: unknown): x is string => typeof x === 'string' && x.length > 0
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
export const isPkType = (x: unknown): x is PkType => typeof x === 'string' && (PK_TYPES as readonly string[]).includes(x)
const isClass = (x: unknown) => typeof x === 'string' && (MOVE_CLASSES as readonly string[]).includes(x)
const has = (o: Obj, k: string) => Object.prototype.hasOwnProperty.call(o, k)

/** Elementi di una mappa (oggetto o Map) come coppie chiave/valore. */
export const entriesOf = (x: unknown): [unknown, unknown][] | null =>
  x instanceof Map ? [...x.entries()] : isObj(x) ? Object.entries(x) : null

/** `{stat, add|mul}`: lo stat non viene confrontato con l'elenco noto (lo fa la normalizzazione, con avviso). */
export const isModLike = (x: unknown): boolean =>
  isObj(x) && isStr(x.stat) && (isNum(x.add) || isNum(x.mul))

const isModList = (x: unknown) => Array.isArray(x) && x.every(isModLike)

export function isMoveDef(x: unknown): boolean {
  if (!isObj(x) || !isStr(x.key)) return false
  if (!isPkType(x.type)) return false
  if (typeof x.arch !== 'string' || !(MOVE_ARCHS as readonly string[]).includes(x.arch)) return false
  return isNum(x.cd) && (isNum(x.dmg) || isNum(x.power))
}

export function isFusionDef(x: unknown): boolean {
  if (!isObj(x) || !isStr(x.key)) return false
  if (typeof x.kind !== 'string' || !(FUSION_KINDS as readonly string[]).includes(x.kind)) return false
  if (!isPkType(x.type) || !isClass(x.cls)) return false
  if (!isNum(x.cd) || !isNum(x.power) || !isNum(x.hits)) return false
  if (x.kind === 'signature') {
    if (!Array.isArray(x.moves) || x.moves.length !== 2 || !x.moves.every(isStr)) return false
  }
  return true
}

/**
 * Campi che indicano una passiva di reliquia: forma piatta (`passiveName`), annidata (`passive.name`)
 * oppure quella reale del gioco, `{passive: "<nome della passiva>", desc, v: {parametri}}`.
 */
const relicPassive = (x: Obj) =>
  isStr(x.passiveName) || (isObj(x.passive) && isStr(x.passive.name)) || (isStr(x.passive) && typeof x.desc === 'string' && isObj(x.v))

/** Parametri di una reliquia, nelle forme note: `params`, `v` (forma reale) o `passive.params`. */
export const relicParams = (x: Obj): unknown =>
  has(x, 'params') ? x.params : has(x, 'v') ? x.v : isObj(x.passive) ? x.passive.params : undefined

export function isItemDef(x: unknown): boolean {
  if (!isObj(x) || !isStr(x.key)) return false
  if (!Number.isInteger(x.rarity) || (x.rarity as number) < 0 || (x.rarity as number) > 4) return false
  if (typeof x.desc !== 'string' || !isModList(x.mods)) return false
  if (has(x, 'max') && !isNum(x.max)) return false
  if (has(x, 'params') || has(x, 'v') || has(x, 'passive') || relicPassive(x) || has(x, 'kind') || has(x, 'arch')) return false
  return true
}

/** Parametri di una reliquia: vuoti, oppure valori numerici (qualche etichetta testuale è tollerata). */
function isParamRecord(x: unknown): boolean {
  if (!isObj(x)) return false
  const vals = Object.values(x)
  if (vals.length === 0) return true
  return vals.every(v => isNum(v) || typeof v === 'string') && vals.some(isNum)
}

export function isRelicDef(x: unknown): boolean {
  if (!isObj(x) || !isStr(x.key) || !isNum(x.rarity) || !isModList(x.mods)) return false
  if (has(x, 'kind') || has(x, 'arch')) return false
  const params = relicParams(x)
  if (params !== undefined && !isParamRecord(params)) return false
  return isObj(params) || relicPassive(x)
}

const STAT6 = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'] as const
const isBaseStats = (x: unknown): x is BaseStats => isObj(x) && STAT6.every(k => isNum(x[k]))
const BASE_FIELDS = ['base', 'stats', 'baseStats', 'bs']

/** Percorso (nome della proprietà, oppure '' per i campi in cima) delle statistiche base. */
function baseStatsField(x: Obj): string | null {
  for (const f of BASE_FIELDS) if (isBaseStats(x[f])) return f
  if (isBaseStats(x)) return ''
  for (const [k, v] of Object.entries(x)) if (isBaseStats(v)) return k
  return null
}

export function findBaseStats(x: unknown): BaseStats | null {
  if (!isObj(x)) return null
  const f = baseStatsField(x)
  if (f === null) return null
  const src = (f === '' ? x : x[f]) as Obj
  return Object.fromEntries(STAT6.map(k => [k, src[k] as number])) as unknown as BaseStats
}

/** Copia del Pokémon grezzo con statistiche base sostituite, nella stessa forma dell'originale. */
export function withBase(x: unknown, base: BaseStats): unknown {
  if (!isObj(x)) return x
  const f = baseStatsField(x)
  if (f === null) return { ...x, base: { ...base } }
  if (f === '') return { ...x, ...base }
  return { ...x, [f]: { ...(x[f] as Obj), ...base } }
}

export function monTypes(x: unknown): PkType[] | null {
  if (!isObj(x)) return null
  if (Array.isArray(x.types)) {
    return x.types.length >= 1 && x.types.length <= 2 && x.types.every(isPkType) ? (x.types as PkType[]) : null
  }
  if (isPkType(x.type)) {
    const t2 = x.type2 ?? x.secondType
    return isPkType(t2) && t2 !== x.type ? [x.type, t2] : [x.type]
  }
  return null
}

export const monKey = (x: Obj): string | null => (isStr(x.key) ? x.key : isStr(x.id) ? x.id : null)

export function isMon(x: unknown): boolean {
  if (!isObj(x) || monKey(x) === null) return false
  if (has(x, 'arch') || has(x, 'kind') || has(x, 'rarity')) return false
  return monTypes(x) !== null && findBaseStats(x) !== null
}

/** Campi che una passiva non ha: dati di altro tipo (Pokémon, mosse, archetipi con `label`, MT con `icon`). */
const NOT_PASSIVE = ['rarity', 'types', 'arch', 'kind', 'base', 'stats', 'label', 'icon']

/**
 * Mappa `key → {name?, desc, mods?, tick?}`. Il nome può mancare (nella mappa principale di buildplan-*.js
 * un terzo delle passive lo prende da abilities.json), ma almeno metà delle voci deve averlo.
 */
export function isPassiveMap(x: unknown): boolean {
  const e = entriesOf(x)
  if (!e || e.length < 3) return false
  const ok = e.every(([k, v]) => typeof k === 'string' && isObj(v) && typeof v.desc === 'string'
    && (v.name === undefined || typeof v.name === 'string')
    && (v.mods === undefined || Array.isArray(v.mods)) && !NOT_PASSIVE.some(f => has(v, f)))
  return ok && e.filter(([, v]) => isStr((v as Obj).name)).length * 2 >= e.length
}

/** Dizionario di traduzione: tante voci stringa → stringa. */
export function isDict(x: unknown): boolean {
  const e = entriesOf(x)
  if (!e || e.length < 20) return false
  const strings = e.filter(([k, v]) => typeof k === 'string' && typeof v === 'string').length
  return strings / e.length >= 0.95
}

export function isTypeChart(x: unknown): boolean {
  const e = entriesOf(x)
  if (!e) return false
  const typed = e.filter(([k]) => isPkType(k))
  if (typed.length < 15 || typed.length !== e.length) return false
  return typed.every(([, row]) => {
    const r = entriesOf(row)
    return r !== null && r.every(([k, v]) => isPkType(k) && isNum(v))
  })
}

// ---------------------------------------------------------------- file di /data/ e roster

const isInt = (x: unknown): x is number => Number.isInteger(x)
const isIdKey = (k: unknown) => typeof k === 'string' && /^\d+$/.test(k)
const mostly = <T>(xs: T[], ok: (x: T) => boolean, share = 0.9) => xs.length > 0 && xs.filter(ok).length >= share * xs.length

/** Specie di pokemon.json: `{id, key, name, types, stats: {hp, atk, def, spa, spd, spe}, evoFrom, abilities}`. */
export const isSpecies = (x: unknown): boolean => isObj(x) && isInt(x.id) && isMon(x)

/** Elenco delle specie (pokemon.json): almeno 20 voci, quasi tutte specie. */
export const isSpeciesList = (x: unknown): boolean => Array.isArray(x) && x.length >= 20 && mostly(x, isSpecies)

/** learnsets.json: `{"<id specie>": [[id mossa, livello], …]}`. */
export function isLearnsetMap(x: unknown): boolean {
  const e = entriesOf(x)
  if (!e || e.length < 20) return false
  return e.every(([k, v]) => isIdKey(k) && Array.isArray(v)
    && v.every(p => Array.isArray(p) && p.length >= 1 && p.length <= 3 && isInt(p[0]) && (p.length < 2 || isNum(p[1]))))
}

/** abilities.json: `{"<id>": {key, name, desc}}`. */
export function isAbilityMap(x: unknown): boolean {
  const e = entriesOf(x)
  if (!e || e.length < 20) return false
  return e.every(([k, v]) => isIdKey(k) && isObj(v) && isStr(v.key) && typeof v.name === 'string')
}

/** moves.json: mosse della Pokédex `{id, key, name, type, cls}` (quelle del gioco hanno invece `arch`). */
export const isDexMove = (x: unknown): boolean =>
  isObj(x) && isInt(x.id) && isStr(x.key) && typeof x.name === 'string' && isPkType(x.type) && !has(x, 'arch')
export const isDexMoveList = (x: unknown): boolean => Array.isArray(x) && x.length >= 20 && mostly(x, isDexMove)

/** items.json: `{"<chiave>": {id, name, desc}}`, chiavi come quelle degli strumenti del gioco. */
export function isItemInfoMap(x: unknown): boolean {
  const e = entriesOf(x)
  if (!e || e.length < 20) return false
  return e.every(([k, v]) => typeof k === 'string' && !isIdKey(k) && isObj(v) && typeof v.name === 'string' && !has(v, 'mods') && !has(v, 'rarity'))
}

/** types.json: `{types: [ordine dei tipi], chart: matrice quadrata attaccante × difensore, names}`. */
export function isTypeTable(x: unknown): boolean {
  if (!isObj(x) || !Array.isArray(x.types) || !Array.isArray(x.chart)) return false
  const n = x.types.length
  if (n < 15 || !x.types.every(isPkType) || x.chart.length !== n) return false
  return x.chart.every(row => Array.isArray(row) && row.length === n && row.every(isNum))
}

/** Matrice di types.json → `{attaccante: {difensore: moltiplicatore}}`. */
export function typeTableToChart(x: Obj): Record<string, Record<string, number>> {
  const types = x.types as PkType[], chart = x.chart as number[][]
  return Object.fromEntries(types.map((a, i) => [a, Object.fromEntries(types.map((d, j) => [d, chart[i]![j]!]))]))
}

/** i18n/<lingua>.json: `{pokemon: {id: nome}, moves: {id: nome}, abilities: {id: {name, desc}}, types: {tipo: nome}, items}`. */
export function isLocaleBundle(x: unknown): boolean {
  if (!isObj(x) || !isObj(x.pokemon) || !isObj(x.types)) return false
  const p = Object.entries(x.pokemon)
  return p.length >= 20 && p.every(([k, v]) => isIdKey(k) && typeof v === 'string')
}

/** Voce del roster giocabile: `{id: specie, passive, kit: [4 mosse]}` (bundle assets-*). */
export const isRosterEntry = (x: unknown): boolean =>
  isObj(x) && isInt(x.id) && isStr(x.passive) && Array.isArray(x.kit) && x.kit.length > 0 && x.kit.every(isStr) && !has(x, 'key')

/** Configurazione della stagione: `{season, maxDex, …}`; il gioco usa solo le specie con id ≤ maxDex. */
export const isSeasonConfig = (x: unknown): boolean =>
  isObj(x) && isInt(x.maxDex) && (x.maxDex as number) > 0 && has(x, 'season')

/** Mappa del gioco: `{id, name, types, weather, residents?: [id di specie], …}` (non tutte hanno `size` o abitanti). */
export const isMapDef = (x: unknown): boolean =>
  isObj(x) && isStr(x.id) && isStr(x.name) && !has(x, 'key')
  && Array.isArray(x.types) && x.types.length > 0 && x.types.every(isPkType)
  && Array.isArray(x.weather) && x.weather.every(isStr)
  && (x.residents === undefined || (Array.isArray(x.residents) && x.residents.every(isInt)))

/** Elenco delle mappe: almeno 4 voci, quasi tutte mappe. */
export const isMapList = (x: unknown): boolean => Array.isArray(x) && x.length >= 4 && mostly(x, isMapDef)

/** Potenziamento del Laboratorio: `{id, name, desc, icon, max, stat?, per?}`. */
export const isLabUpgrade = (x: unknown): boolean =>
  isObj(x) && isStr(x.id) && isStr(x.name) && typeof x.desc === 'string' && isStr(x.icon) && isInt(x.max) && (x.max as number) > 0
  && !has(x, 'key') && !has(x, 'rarity') && (x.stat === undefined || (isStr(x.stat) && typeof x.per === 'number'))

/** Elenco del Laboratorio: almeno 8 voci, quasi tutte potenziamenti, e almeno 3 con una statistica. */
export const isLabList = (x: unknown): boolean =>
  Array.isArray(x) && x.length >= 8 && mostly(x, isLabUpgrade) && x.filter(u => isObj(u) && isStr(u.stat)).length >= 3

// ---------------------------------------------------------------- funzioni

/** Pokémon finto usato per provare le funzioni quando non se ne ha uno vero. */
export const FAKE_MON = {
  key: 'probe', name: 'Probe', types: ['normal'],
  base: { hp: 50, atk: 50, def: 50, spa: 50, spd: 50, spe: 50 },
  passive: undefined, learnable: [] as string[], moves: [] as string[],
}

const tryCall = (fn: (...a: unknown[]) => unknown, args: unknown[]): { ok: true; v: unknown } | { ok: false } => {
  try { return { ok: true, v: fn(...args) } } catch { return { ok: false } }
}

/** Solo le statistiche base, se il Pokémon le ha in un campo (la funzione del gioco legge `e.hp`, `e.atk`…). */
const baseOrSelf = (mon: unknown): unknown => findBaseStats(mon) ?? mon

/**
 * Forme di chiamata provate per la funzione statistiche: col Pokémon intero oppure con le sole statistiche
 * base (forma reale: `a(base, livello, mods)`), con e senza il terzo argomento.
 */
export const statsCallArgs = (mon: unknown, level: number): unknown[][] =>
  [[mon, level], [mon, level, {}], [baseOrSelf(mon), level], [baseOrSelf(mon), level, {}]]

/** Forme di chiamata provate per la funzione della classe: Pokémon intero o sole statistiche base. */
export const classCallArgs = (mon: unknown): unknown[][] => [[mon], [baseOrSelf(mon)]]

export const looksLikeStatBlock = (out: unknown): boolean =>
  isObj(out) && ['maxHp', 'regen', 'armor', 'moveSpeed'].every(k => isNum(out[k]))

export function isStatsFn(fn: unknown, sampleMon: unknown = FAKE_MON): boolean {
  if (typeof fn !== 'function') return false
  return statsCallArgs(sampleMon, 10).some(args => {
    const r = tryCall(fn as (...a: unknown[]) => unknown, args)
    return r.ok && looksLikeStatBlock(r.v)
  })
}

/** Tre Pokémon di prova con l'esito atteso: fisico, speciale, bilanciato. */
export function classCases(sampleMon: unknown): { mon: unknown; expect: 'physical' | 'special' | null }[] {
  return [
    { mon: withBase(sampleMon, { hp: 50, atk: 150, def: 50, spa: 30, spd: 50, spe: 50 }), expect: 'physical' },
    { mon: withBase(sampleMon, { hp: 50, atk: 30, def: 50, spa: 150, spd: 50, spe: 50 }), expect: 'special' },
    { mon: withBase(sampleMon, { hp: 50, atk: 60, def: 50, spa: 60, spd: 50, spe: 50 }), expect: null },
  ]
}

export function isClassFn(fn: unknown, sampleMon: unknown = FAKE_MON): boolean {
  if (typeof fn !== 'function') return false
  return classCallArgs(sampleMon).some((_, form) => classCases(sampleMon).every(c => {
    const r = tryCall(fn as (...a: unknown[]) => unknown, classCallArgs(c.mon)[form]!)
    return r.ok && r.v === c.expect
  }))
}

export interface FusionSample { a: string; b: string; moveA?: unknown; moveB?: unknown; expectKey: string }
export const FAKE_FUSION_SAMPLE: FusionSample = { a: 'razor-leaf', b: 'solar-beam', expectKey: 'fu-1' }

/** Forme di chiamata provate per il risolutore di fusioni: chiavi, oggetti mossa, array. */
export function fusionCallArgs(s: Pick<FusionSample, 'a' | 'b' | 'moveA' | 'moveB'>): unknown[][] {
  const ma = s.moveA ?? { key: s.a }, mb = s.moveB ?? { key: s.b }
  return [[s.a, s.b], [ma, mb], [[s.a, s.b]], [[ma, mb]]]
}

/** Chiave della fusione restituita dal risolutore (oggetto con key, oppure stringa). */
export const fusionResultKey = (out: unknown): string | null =>
  isStr(out) ? out : isObj(out) && isStr(out.key) ? out.key : isObj(out) && isObj(out.def) && isStr(out.def.key) ? out.def.key : null

export function isFusionResolver(fn: unknown, sample: FusionSample = FAKE_FUSION_SAMPLE): boolean {
  if (typeof fn !== 'function') return false
  return fusionCallArgs(sample).some(args => {
    const r = tryCall(fn as (...a: unknown[]) => unknown, args)
    return r.ok && fusionResultKey(r.v) === sample.expectKey
  })
}

// ---------------------------------------------------------------- vitamine, forme, extra per specie

/** Vitamina: `{key, name, icon, stat, per, kind: 'add'|'mul', desc, extra?, dice?}` (senza rarità né id). */
export const isVitaminDef = (x: unknown): boolean =>
  isObj(x) && isStr(x.key) && isStr(x.name) && isStr(x.icon) && isStr(x.stat) && isNum(x.per)
  && (x.kind === 'add' || x.kind === 'mul') && !has(x, 'rarity') && !has(x, 'id') && !has(x, 'arch')

/** Forme di Johto: `[{form, member, from, at}]` (id di specie e momento: `grow`, `evo`, `eevee`). */
export const isFormList = (x: unknown): boolean =>
  Array.isArray(x) && x.length >= 3 && x.every(f => isObj(f) && isInt(f.form) && isInt(f.member) && isInt(f.from) && isStr(f.at))

/** Mod in più per specie: `{<id specie>: {desc, mods, rain?}}`, chiavi tutte intere. */
export function isSpeciesExtraMap(x: unknown): boolean {
  const e = entriesOf(x)
  if (!e || e.length < 3) return false
  return e.every(([k, v]) => (typeof k === 'number' || (typeof k === 'string' && /^\d+$/.test(k)))
    && isObj(v) && typeof v.desc === 'string' && isModList(v.mods) && (v.rain === undefined || isModList(v.rain)))
}

export interface PassiveSpeciesRule { passive: string; species: number[]; mods: { stat: string; add?: number; mul?: number }[] }

/** `{stat:\`x\`,add:1}` → mod; null se non è un mod semplice. */
function parseModText(t: string): { stat: string; add?: number; mul?: number } | null {
  const m = /^\{stat:[`"']([\w]+)[`"'],(add|mul):(-?\d*\.?\d+(?:e-?\d+)?)\}$/.exec(t.trim())
  return m ? { stat: m[1]!, [m[2]!]: Number(m[3]) } : null
}

/**
 * Regole "passiva + specie" del gruppo della passiva, lette come TESTO dal bundle (non sono esportate):
 * una tabella `{passiva: id specie}` usata come `speciesId===T[passiva] && push({stat, add})`, e una
 * `{passiva: {forms: [id…], mods: [...]}}`. Ritorna [] se la forma non si riconosce.
 */
export function findPassiveSpeciesRules(code: string): PassiveSpeciesRule[] {
  const out: PassiveSpeciesRule[] = []
  const formRe = /([\w$]+)=\{((?:"?[a-z][\w-]*"?:\{forms:\[[\d,]+\],mods:\[[^\]]*\]\},?)+)\}/g
  for (const m of code.matchAll(formRe)) {
    for (const e of m[2]!.matchAll(/"?([a-z][\w-]*)"?:\{forms:\[([\d,]+)\],mods:\[([^\]]*)\]\}/g)) {
      const mods = [...e[3]!.matchAll(/\{[^{}]*\}/g)].map(x => parseModText(x[0]))
      if (mods.some(x => !x)) continue
      out.push({ passive: e[1]!, species: e[2]!.split(',').map(Number), mods: mods as PassiveSpeciesRule['mods'] })
    }
  }
  const tableRe = /([\w$]+)=\{((?:"?[a-z][\w-]*"?:\d+,)*"?[a-z][\w-]*"?:\d+)\}/g
  for (const m of code.matchAll(tableRe)) {
    const name = m[1]!.replace(/\$/g, '\\$')
    const use = new RegExp(String.raw`speciesId===${name}\[[\w$]+\]&&[\w$]+\.push\((\{[^{}]*\})\)`).exec(code)
    const mod = use ? parseModText(use[1]!) : null
    if (!mod) continue
    for (const e of m[2]!.matchAll(/"?([a-z][\w-]*)"?:(\d+)/g)) out.push({ passive: e[1]!, species: [Number(e[2])], mods: [mod] })
  }
  return out
}

/**
 * Tabella degli archetipi delle mosse: `{<arch>: {dmg, cd, …, stats: [statistiche migliorabili]}}`, con almeno
 * 10 archetipi noti e liste di statistiche note.
 */
export function isArchetypeTable(x: unknown): boolean {
  const e = entriesOf(x)
  if (!e || e.length < 10) return false
  return e.every(([k, v]) => typeof k === 'string' && (MOVE_ARCHS as readonly string[]).includes(k)
    && isObj(v) && isNum(v.dmg) && isNum(v.cd) && Array.isArray(v.stats) && v.stats.length > 0
    && v.stats.every(st => (UPGRADE_STATS as readonly string[]).includes(st as string)))
}
