import { resolveFusion } from '../engine/combat'
import { translate } from '../engine/i18n'
import { DEFAULT_TIER, difficultyOf } from '../engine/pressure'
import type { PlanStep } from '../engine/optimizer'
import type { GameData } from '../engine/types'
import { blessingName } from '../engine/blessings'
import { FOSSIL_NAME, MAP_ELEMENT_NAME } from '../engine/mapchoices'
import type { MapChoice } from '../engine/mapchoices'
import { MAP_SOURCE } from '../engine/mapmods'
import { BLESSING_SOURCE, PORYGON_SOURCE } from '../engine/effects'

/** Nota per la Sopravvivenza: la modalità senza fine del gioco forza il livello Normale. */
export const ENDLESS_TIER_NOTE = 'La Sopravvivenza si gioca sempre a difficoltà Normale.'

export type Names = ReturnType<typeof makeNames>

/**
 * Nomi italiani per le chiavi dei dati di gioco (traduzione mancante → spagnolo + " ·ES").
 * Una chiave sconosciuta è mostrata così com'è.
 */
export function makeNames(data: GameData) {
  const dict = data.dict ?? {}
  // Memo per nome: le liste (PickMon, Consigliere) ritraducono gli stessi nomi a ogni render.
  const trCache = new Map<string, { text: string; missing: boolean }>()
  const translated = (es: string) => {
    let t = trCache.get(es)
    if (!t) { t = translate(es, dict); trCache.set(es, t) }
    return t
  }
  const tr = (es: string) => translated(es).text
  const moves = new Map(data.moves.map(m => [m.key, m]))
  const by = <T extends { key: string; name: string }>(list: T[]) => {
    const m = new Map(list.map(x => [x.key, x]))
    return (key: string) => { const x = m.get(key); return x ? tr(x.name) : key }
  }
  // I nomi dei Pokémon sono nomi propri (uguali in italiano e spagnolo): mai il marcatore ·ES.
  const monByKey = new Map(data.mons.map(m => [m.key, m]))
  const mon = (key: string) => {
    const m = monByKey.get(key)
    if (!m) return key
    const t = translated(m.name)
    return t.missing ? m.name : t.text
  }
  const move = by(data.moves)
  const item = by(data.items)
  const relic = by(data.relics)
  const passive = by(data.passives)
  const vitaminName = by(data.vitamins ?? [])
  /** Chiave della vitamina (GameData.vitamins), anche con il prefisso `vitamin:` delle sorgenti. */
  const vitamin = (key: string) => vitaminName(key.startsWith('vitamin:') ? key.slice('vitamin:'.length) : key)
  const pair = (key: string): [string, string] | null => {
    const parts = key.split('+')
    return parts.length === 2 ? [parts[0], parts[1]] : null
  }
  /** "A + B", senza la fusione. */
  const unionPair = (key: string) => {
    const p = pair(key)
    return p ? `${move(p[0])} + ${move(p[1])}` : key
  }
  /** "A + B → Fusione" se entrambe le mosse sono note. */
  const union = (key: string) => {
    const p = pair(key)
    if (!p) return key
    const a = moves.get(p[0]), b = moves.get(p[1])
    const base = unionPair(key)
    return a && b ? `${base} → ${tr(resolveFusion(a, b, data.fusions).name)}` : base
  }
  const has = (list: { key: string }[], k: string) => list.some(x => x.key === k)
  /** Nome di una sorgente di ScoreBreakdown (contributi / non valutati). */
  /** Nome italiano breve di una benedizione o di una statistica di Porygon. */
  const blessing = (key: string) => blessingName(key)
  /** Riga di un elemento della mappa: «Ditto: copia Acqua Mistica», «Altare di Gengar: sì in zona 1» (solo nomi). */
  const mapChoice = (c: MapChoice, endless = false): string => {
    const name = MAP_ELEMENT_NAME[c.key]
    const where = c.zones?.length ? ` in ${endless ? (c.zones.length > 1 ? 'tratti' : 'tratto') : (c.zones.length > 1 ? 'zone' : 'zona')} ${c.zones.join(', ')}` : ''
    if (c.key === 'ditto') return c.items?.length ? `${name}: copia ${c.items.map(item).join(', poi ')}` : `${name}: niente da copiare`
    if (c.key === 'fossile') return c.verdict === 'si' && c.option ? `${name}: ${FOSSIL_NAME[c.option]}${where}` : `${name}: nessun fossile`
    if (c.key === 'grido-rhydon' && c.verdict === 'si' && c.zones?.length) {
      const n = (i: number) => { const k = c.counts?.[i] ?? 1; return k === 1 ? '1 grido' : `${k} grida` }
      return `${name}: ${c.zones.map((z, i) => `${n(i)} in ${endless ? 'tratto' : 'zona'} ${z}`).join(', ')}`
    }
    if (c.verdict === 'si') return `${name}: sì${where}`
    if (c.verdict === 'no') return `${name}: no`
    return `${name}: non valutato`
  }
  const source = (src: string): string => {
    if (src.startsWith('vitamin:')) return vitamin(src)
    if (src.startsWith(MAP_SOURCE)) { const k = src.slice(MAP_SOURCE.length); if (k.startsWith('strumento:')) return `Mappa: ${item(k.slice(10))} (a caso)`; return `Mappa: ${k.startsWith('fossile-') ? FOSSIL_NAME[k.slice(8) as keyof typeof FOSSIL_NAME] ?? k : MAP_ELEMENT_NAME[k as keyof typeof MAP_ELEMENT_NAME] ?? k}` }
    if (src.startsWith(BLESSING_SOURCE)) return `Benedizione: ${blessing(src.slice(BLESSING_SOURCE.length))}`
    if (src.startsWith(PORYGON_SOURCE)) return `Porygon: ${blessing(src.slice(PORYGON_SOURCE.length))}`
    if (has(data.items, src)) return item(src)
    if (has(data.relics, src)) return relic(src)
    if (has(data.moves, src)) return move(src)
    if (has(data.passives, src)) return passive(src)
    if (has(data.mons, src)) return mon(src)
    if (pair(src)) return unionPair(src)
    return src
  }
  const step = (s: Pick<PlanStep, 'kind' | 'key'>): string => {
    switch (s.kind) {
      case 'move': return `Mossa: ${move(s.key)}`
      case 'union': return `Unione: ${union(s.key)}`
      case 'item': return `Strumento: ${item(s.key)}`
      case 'relic': return `Reliquia: ${relic(s.key)}`
      case 'vitamin': return `Vitamina: ${vitamin(s.key)}`
    }
  }
  const map = by(data.maps ?? [])
  const passiveDescs = new Map(data.passives.map(p => [p.key, p.desc]))
  /** Descrizione della passiva, tradotta; vuota se non c'è. */
  const passiveDesc = (key: string) => { const d = passiveDescs.get(key); return d ? tr(d) : '' }
  /** Livelli di difficoltà dei dati, con il nome italiano (senza tabella: solo Normale). */
  const difficulties = (data.difficulties?.length ? data.difficulties : [difficultyOf(data, DEFAULT_TIER)!])
    .map(t => ({ tier: t.tier, label: tr(t.name) }))
  /** Nome italiano del livello di difficoltà. */
  const difficulty = (tier: number) => difficulties.find(t => t.tier === tier)?.label ?? String(tier)
  return { tr, mon, move, item, relic, passive, passiveDesc, map, vitamin, blessing, mapChoice, union, unionPair, source, step, difficulties, difficulty }
}
