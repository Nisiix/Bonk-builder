/**
 * Analisi una tantum: build di fine partita migliori per ogni forma finale di ogni linea evolutiva
 * (leggendari compresi), per ogni mappa e per le tre modalità, con il Laboratorio al massimo. Le
 * Megaevoluzioni sono valutate sulla stessa build (Forma Massima temporanea). Usa solo il motore e
 * data/game-data.json; evoluzioni e Forme Massime arrivano da un JSON estratto dalla cache locale.
 *   npx tsx scripts/analysis/best-builds.ts <analysis-extra.json> <out.json> [common] [mappa,mappa…]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { optimize } from '../../src/engine/optimizer'
import { evaluate } from '../../src/engine/objectives'
import type { Build, GameData, Mod, Mon, Objective, PassiveDef } from '../../src/engine/types'

interface Evo { id: number; key: string; evoFrom: number | null; evoStage: number; family: number; legendary: boolean; mythical: boolean }
interface Form { key: string; move: string; abil: string | null; abilDesc: string | null; type: string; cls: string; mods: Mod[] }

const [extraPath, outPath, variant, mapArg] = process.argv.slice(2)
const full = JSON.parse(readFileSync('data/game-data.json', 'utf8')) as GameData
/** "common": solo strumenti e Reliquie di rarità ≤ 2, cioè quelli che si trovano in quasi ogni partita. */
const data: GameData = variant === 'common'
  ? { ...full, items: full.items.filter(i => i.rarity <= 2), relics: full.relics.filter(r => r.rarity <= 2) }
  : full
const extra = JSON.parse(readFileSync(extraPath, 'utf8')) as { evo: Evo[]; forms: Form[] }
/** Fine partita: da 44 in su il Pokémon è completamente cresciuto. */
const LEVEL = 50
const OBJ: Objective[] = ['survival', 'speed', 'damage']

const byId = new Map(extra.evo.map(e => [e.id, e]))
const monByKey = new Map(data.mons.map(m => [m.key, m]))
const hasChild = new Set(extra.evo.filter(e => e.evoFrom && byId.has(e.evoFrom)).map(e => e.evoFrom!))

/** Catena dalla radice (nei dati) alla forma finale. */
function chain(e: Evo): Evo[] {
  const out = [e]
  let cur = e
  while (cur.evoFrom && byId.has(cur.evoFrom)) { cur = byId.get(cur.evoFrom)!; out.unshift(cur) }
  return out
}

const megas = extra.forms.filter(f => f.key.startsWith('mega-') && f.mods.length)
const megaOf = (id: number) => megas.filter(f => Number(f.key.slice(5).replace(/[xy]$/, '')) === id)

/** Copia dei dati in cui la forma finale conosce le mosse di tutta la linea (il gioco le conserva). */
function lineData(final: Mon, line: Evo[], megaMods: Mod[] | null): { data: GameData; key: string } {
  const learn = new Set<string>()
  for (const e of line) for (const k of monByKey.get(e.key)?.learnable ?? []) learn.add(k)
  const key = `${final.key}__line`
  let passive = final.passive
  const passives = [...data.passives]
  if (megaMods) {
    const base = data.passives.find(p => p.key === final.passive)
    const p: PassiveDef = { key: `${final.passive ?? 'none'}__mega`, name: base?.name ?? '', desc: base?.desc ?? '', mods: [...(base?.mods ?? []), ...megaMods], hasTick: base?.hasTick ?? false }
    passives.push(p)
    passive = p.key
  }
  const mon: Mon = { ...final, key, passive, learnable: [...learn] }
  return { data: { ...data, mons: [...data.mons, mon], passives }, key }
}

const tr = (s: string) => data.dict?.[s] ?? s
const nameOf = (kind: 'move' | 'item' | 'relic', k: string) => {
  const list = kind === 'move' ? data.moves : kind === 'item' ? data.items : data.relics
  return tr(list.find(x => x.key === k)?.name ?? k)
}
const describe = (b: Build) => ({
  moves: b.moves.map(k => ({ key: k, name: nameOf('move', k), type: data.moves.find(m => m.key === k)?.type })),
  unions: b.unions.map(([a, c]) => `${nameOf('move', a)} + ${nameOf('move', c)}`),
  items: Object.entries(b.items).map(([k, n]) => ({ key: k, name: nameOf('item', k), copies: n })),
  relics: b.relics.map(k => ({ key: k, name: nameOf('relic', k) })),
  vitamins: b.vitamins,
})

const finals = extra.evo.filter(e => !hasChild.has(e.id) && monByKey.has(e.key))
const allMaps = (data.maps ?? []).map(m => m.key)
const maps = mapArg && mapArg !== 'all' ? mapArg.split(',') : allMaps
const results: unknown[] = []
const t0 = Date.now()
for (const e of finals) {
  const mon = monByKey.get(e.key)!
  const line = chain(e)
  const forms = variant === 'common' ? [] : megaOf(e.id)
  const entry: any = {
    key: mon.key, name: mon.name, types: mon.types, base: mon.base, line: line.map(x => x.key),
    legendary: e.legendary || e.mythical, passive: data.passives.find(p => p.key === mon.passive) ?? null,
    megas: forms.map(f => ({ key: f.key, move: tr(f.move), abil: f.abil && tr(f.abil), abilDesc: f.abilDesc && tr(f.abilDesc), mods: f.mods })),
    byMap: {},
  }
  const ld = lineData(mon, line, null)
  const megaData = forms.map(f => ({ f, md: lineData(mon, line, f.mods) }))
  for (const map of maps) {
    const byObj: any = {}
    for (const o of OBJ) {
      const r = optimize(ld.data, { monKey: ld.key, objective: o, level: LEVEL, fourthSlot: true, labMax: true, map })
      const res: any = { score: r.score.total, axes: r.score.axes, build: describe(r.build), unmodeled: r.score.unmodeled.length }
      // Mega sulla stessa build: è una forma temporanea, la build resta quella del Pokémon base.
      res.mega = megaData.map(({ f, md }) => ({ key: f.key, sameBuildScore: evaluate({ ...r.build, monKey: md.key }, md.data, o).total }))
      byObj[o] = res
    }
    entry.byMap[map] = byObj
  }
  results.push(entry)
  process.stderr.write(`${results.length}/${finals.length} ${mon.key} (${((Date.now() - t0) / 1000).toFixed(0)} s)\n`)
}
writeFileSync(outPath, JSON.stringify({ version: data.version, level: LEVEL, labMax: true, maps, results }, null, 1))
