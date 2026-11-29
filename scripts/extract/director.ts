/**
 * Direttore delle apparizioni (partita classica) letto come TESTO dai bundle (mai eseguito), come per l'armatura:
 * ogni costante si cerca con un'espressione ancorata a nomi stabili (stage, bst, atk, finalSwarm, iframes…).
 * Se una costante manca il direttore non viene scritto e l'estrazione lo segnala: niente numeri inventati.
 */
import type { DirectorDef } from '../../src/engine/types'

const N = String.raw`(\d*\.?\d+)`
const L = String.raw`([\d.,]+)`
const V = String.raw`[\w$]+`
const list = (s: string) => s.split(',').filter(Boolean).map(Number)

type Found = Partial<DirectorDef>

interface Probe { keys: (keyof DirectorDef)[]; find: (code: string) => Found | null }

const re = (src: string) => new RegExp(src)

const PROBES: Probe[] = [
  {
    // spostamento del tempo per zona e curva della vita: (1 + lin × m + quad × max(0, m − ritardo)²) × zona
    keys: ['timeOffset', 'hpZone', 'hpQuad', 'hpDelay1', 'hpLin'],
    find(code) {
      const m = re(String.raw`=\[${L}\];function ${V}\(e,t\)\{let n=\[${L}\]\[e-1\]\?\?${N},r=\[${L}\]\[e-1\]\?\?${N},i=Math\.max\(0,t-\(e===1\?${N}:0\)\);return\(1\+t\*${N}\+i\*i\*r\)\*n\}`).exec(code)
      return m ? { timeOffset: list(m[1]!), hpZone: list(m[2]!), hpQuad: list(m[4]!), hpDelay1: Number(m[6]), hpLin: Number(m[7]) } : null
    },
  },
  {
    // tabella dei livelli di difficoltà: si usa il primo valore (difficoltà normale) di late e lateEnd
    keys: ['late', 'lateEnd'],
    find(code) {
      const m = /\{hp:\[[\d.,]+\],dmg:\[[^{}]*?lateEnd:\[[\d.,]+\][^{}]*\}/.exec(code)
      if (!m) return null
      const get = (k: string) => { const x = new RegExp(String.raw`[{,]${k}:\[${L}\]`).exec(m[0]); return x ? list(x[1]!) : null }
      const late = get('late'), lateEnd = get('lateEnd')
      return late && lateEnd ? { late, lateEnd } : null
    },
  },
  {
    // danno per zona e rendita dei crediti: base + lin × τ + pow × (τ/60)^esp
    keys: ['dmgZone', 'incomeBase', 'incomeLin', 'incomePow', 'incomeExp'],
    find(code) {
      const m = re(String.raw`=\[${L}\],${V}=e=>${N}\+${N}\*e\+${N}\*\(e\/60\)\*\*${N}`).exec(code)
      return m ? { dmgZone: list(m[1]!), incomeBase: Number(m[2]), incomeLin: Number(m[3]), incomePow: Number(m[4]), incomeExp: Number(m[5]) } : null
    },
  },
  {
    // costo di una carta (specie) del mazzo del direttore: 1 + BST / k crediti
    keys: ['costPerBst'],
    find(code) {
      const m = re(String.raw`let ${V}=1\+${V}\.bst\/${N};this\.cards\.push\(\{id:${V}\.id,cost:`).exec(code)
      return m ? { costPerBst: Number(m[1]) } : null
    },
  },
  {
    keys: ['capBase', 'capLin', 'capQuad', 'capStage'],
    find(code) {
      const m = re(String.raw`Math\.round\(\(${N}\+${V}\*${N}\+\(${V}\/60\)\*\*2\*${N}\)\*\(1\+\(${V}\.stage-1\)\*${N}\)`).exec(code)
      return m ? { capBase: Number(m[1]), capLin: Number(m[2]), capQuad: Number(m[3]), capStage: Number(m[4]) } : null
    },
  },
  {
    keys: ['incomeStage', 'swarmIncome'],
    find(code) {
      const m = re(String.raw`\*\(1\+\(${V}\.stage-1\)\*${N}\)\*${V}\.difficulty\*${V}\.enemyAmount\*${V}\.diff\.enemyAmount\*\(this\.finalSwarm\?${N}:1\)`).exec(code)
      return m ? { incomeStage: Number(m[1]), swarmIncome: Number(m[2]) } : null
    },
  },
  {
    keys: ['eliteBase', 'eliteMin', 'eliteStage'],
    find(code) {
      const m = re(String.raw`${N}\+this\.run\.stageTime\/60\*${N}\+\(this\.run\.stage-1\)\*${N}`).exec(code)
      return m ? { eliteBase: Number(m[1]), eliteMin: Number(m[2]), eliteStage: Number(m[3]) } : null
    },
  },
  {
    // élite e statistica «difficulty» del giocatore (+ k × (difficulty − 1)); niente élite all'inizio della zona 1
    keys: ['eliteDifficulty', 'eliteSafeSecs'],
    find(code) {
      const safe = re(String.raw`this\.run\.stage===1&&this\.run\.stageTime<${N}[,;]`).exec(code)
      const k = re(String.raw`\(this\.run\.player\.stats\.difficulty-1\)\*${N}\+`).exec(code)
      return safe && k ? { eliteDifficulty: Number(k[1]), eliteSafeSecs: Number(safe[1]) } : null
    },
  },
  {
    keys: ['dmgLin'],
    find(code) {
      const m = re(String.raw`return\(1\+${V}\*${N}\)\*${V}\*${V}\*this\.${V}\(${V}\.dmg`).exec(code)
      return m ? { dmgLin: Number(m[1]) } : null
    },
  },
  {
    keys: ['early', 'earlyExtra', 'earlyUntil'],
    find(code) {
      const m = re(String.raw`return ${N}\+${N}\*Math\.max\(0,1-this\.${V}\(\)\/${N}\)`).exec(code)
      return m ? { early: Number(m[1]), earlyExtra: Number(m[2]), earlyUntil: Number(m[3]) } : null
    },
  },
  {
    keys: ['timeOffsetRamp'],
    find(code) {
      const m = re(String.raw`\[this\.run\.stage-1\]\?\?0\)\*Math\.min\(1,${V}\/${N}\)`).exec(code)
      return m ? { timeOffsetRamp: Number(m[1]) } : null
    },
  },
  {
    keys: ['swarmHp', 'swarmDmg'],
    find(code) {
      const m = re(String.raw`=\{hp:${N},dmg:${N},near:\[`).exec(code)
      return m ? { swarmHp: Number(m[1]), swarmDmg: Number(m[2]) } : null
    },
  },
  {
    keys: ['stageSeconds'],
    find(code) {
      const m = /this\.stageTime>=(\d+)&&this\.director\./.exec(code)
      return m ? { stageSeconds: Number(m[1]) } : null
    },
  },
  {
    // vita di un nemico (12 + BST × k) e moltiplicatore dell'élite (il primo «×=» dopo)
    keys: ['enemyHpBase', 'enemyHpPerBst', 'eliteHp'],
    find(code) {
      const m = re(String.raw`=\(${N}\+${V}\.bst\*${N}\)\*${V},`).exec(code)
      if (!m) return null
      const e = re(String.raw`${V}&&\(${V}\*=${N}\)`).exec(code.slice(m.index, m.index + 400))
      return e ? { enemyHpBase: Number(m[1]), enemyHpPerBst: Number(m[2]), eliteHp: Number(e[1]) } : null
    },
  },
  {
    // danno di un nemico; l'élite è il quinto caso della catena di moltiplicatori
    keys: ['enemyDmgBase', 'enemyDmgAtkDiv', 'enemyDmgSpaDiv', 'eliteDmg'],
    find(code) {
      const m = re(String.raw`\(${N}\+${V}\.atk\/${N}\+${V}\.spa\/${N}\)\*${V}\*\(${V}\?[\d.]+:${V}\?[\d.]+:${V}\?[\d.]+:${V}\?[\d.]+:${V}\?${N}:1\)`).exec(code)
      return m ? { enemyDmgBase: Number(m[1]), enemyDmgAtkDiv: Number(m[2]), enemyDmgSpaDiv: Number(m[3]), eliteDmg: Number(m[4]) } : null
    },
  },
  {
    // tetto di un colpo da contatto (frazione dei PS massimi), passato alla funzione dei danni
    keys: ['hitCap'],
    find(code) {
      const m = re(String.raw`\?\.25:(${V});${V}\.hurt\(this\.dmg\[`).exec(code)
      if (!m) return null
      const v = new RegExp(String.raw`[,;]${m[1]!.replace(/\$/g, '\\$')}=${N}[,;]`).exec(code)
      return v ? { hitCap: Number(v[1]) } : null
    },
  },
  {
    keys: ['hitIframes', 'dodgeIframes'],
    find(code) {
      const hit = re(String.raw`this\.iframes=${N},this\.flash=1`).exec(code)
      const dodge = re(String.raw`chance\(this\.stats\.evasion[^{]*\{${V}\.stats\.dodges\+\+,this\.iframes=${N}`).exec(code)
      return hit && dodge ? { hitIframes: Number(hit[1]), dodgeIframes: Number(dodge[1]) } : null
    },
  },
  {
    keys: ['maxEnemies'],
    find(code) {
      const m = re(String.raw`maxEnemies=this\.coop\?\d+:(${V})`).exec(code)
      if (!m) return null
      const v = new RegExp(String.raw`[,;]${m[1]!.replace(/\$/g, '\\$')}=(\d+)[,;]`).exec(code)
      return v ? { maxEnemies: Number(v[1]) } : null
    },
  },
]

export interface DirectorResult { director: DirectorDef | null; missing: (keyof DirectorDef)[]; sources: Partial<Record<keyof DirectorDef, string>> }

/** Cerca le costanti del direttore nei bundle (`files`: nome → testo). */
export function findDirector(files: Record<string, string>): DirectorResult {
  const out: Found = {}
  const sources: DirectorResult['sources'] = {}
  const missing: (keyof DirectorDef)[] = []
  for (const p of PROBES) {
    let hit: Found | null = null
    for (const [name, code] of Object.entries(files)) {
      hit = p.find(code)
      if (hit) { for (const k of p.keys) sources[k] = name; break }
    }
    if (hit) Object.assign(out, hit)
    else missing.push(...p.keys)
  }
  return { director: missing.length ? null : (out as DirectorDef), missing, sources }
}
