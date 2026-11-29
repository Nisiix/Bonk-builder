/**
 * Lotte con i boss, modalità senza fine e Prórroga del santuario lette come TESTO dai bundle (mai eseguito),
 * come il direttore: espressioni ancorate a nomi stabili (BOSS_ZONE_HP, guardian, meter.budget, cataclysm,
 * apocalypse, night, rescues, collapse, roundSecs…). Se un pezzo manca quel blocco non viene scritto e
 * l'estrazione lo segnala: niente numeri inventati.
 */
import type { BossFightDef, BossStrikeDef, EndlessDef, OvertimeDef } from '../../src/engine/types'

const N = String.raw`(\d*\.?\d+)`
const L = String.raw`([\d.,]+)`
const V = String.raw`[\w$]+`
const list = (s: string) => s.split(',').filter(Boolean).map(Number)
const re = (src: string) => new RegExp(src)
const esc = (name: string) => name.replace(/\$/g, '\\$')
/** Valore di una costante numerica `nome=numero` del bundle (null se non c'è). */
const constOf = (code: string, name: string): number | null => {
  const m = new RegExp(String.raw`[,;\s]${esc(name)}=${N}[,;]`).exec(code)
  return m ? Number(m[1]) : null
}

export interface ModesResult {
  bossFights: BossFightDef | null
  bossStrikes: BossStrikeDef | null
  endless: EndlessDef | null
  overtime: OvertimeDef | null
  missing: string[]
  sources: Record<string, string>
}

type Probe<T> = { name: string; find: (code: string) => Partial<T> | null }

const BOSS: Probe<BossFightDef>[] = [
  {
    // vita per zona dei boss, secondi delle lotte, minimo di minuti della curva, budget dal DPS recente, tempo minimo, tetto
    name: 'lotte',
    find(code) {
      const m = re(String.raw`BOSS_ZONE_HP\`,\[${L}\]\);var ${V}=\{guardian:\[${L}\],legendary:${N},[^}]*\},${V}=${N};function ${V}\(e,t\)\{return e\.combat\.meter\.budget\(t\*\(1\+${N}\*e\.tier\)\*e\.player\.stats\.difficulty\)\}var ${V}=\{guardian:\[${L}\][^}]*\};function ${V}\(e,t,n\)\{let r=e\.enemies;t<0\|\|!Number\.isFinite\(n\)\|\|\(n=Math\.min\(n,r\.maxHp\[t\]\*${N}\)`).exec(code)
      return m ? { zoneHp: list(m[1]!), guardianSecs: list(m[2]!), legendarySecs: Number(m[3]), minMinutes: Number(m[4]), tierK: Number(m[5]), capSecs: list(m[6]!), hpCap: Number(m[7]) } : null
    },
  },
  {
    // riserva del tetto al danno dei guardiani: secondi di danno che possono arrivare subito (secchio pieno)
    name: 'riserva',
    find(code) {
      const m = re(String.raw`\.capRate\[${V}\]=${V}\.maxHp\[${V}\]\/${V},${V}\.capBank\[${V}\]=${V}\.capRate\[${V}\]\*${N}`).exec(code)
      return m ? { capBank: Number(m[1]) } : null
    },
  },
  {
    // moltiplicatori della vita alla comparsa: élite, Alfa, boss (il terzo della catena)
    name: 'vita del boss',
    find(code) {
      const m = re(String.raw`=\(${N}\+${V}\.bst\*${N}\)\*${V},`).exec(code)
      if (!m) return null
      const e = re(String.raw`${V}&&\(${V}\*=${N}\),${V}&&\(${V}\*=${N}\),${V}&&\(${V}\*=${N}\)`).exec(code.slice(m.index, m.index + 400))
      return e ? { bossHp: Number(e[3]) } : null
    },
  },
  {
    // leggendario del santuario: curva di una zona a un minuto fisso × vita della 4ª zona × fattori
    name: 'santuario',
    find(code) {
      const m = re(String.raw`${V}\.${V}\(${N},${N}\)\*${V}\.BOSS_ZONE_HP\[3\]\*this\.diff\.enemyHp\*this\.player\.stats\.difficulty((?:\*${N})+),${V}=this\.boss\.spawn\(`).exec(code)
      return m ? { sanctuaryStage: Number(m[1]), sanctuaryMinutes: Number(m[2]), sanctuaryHp: m[3]!.split('*').filter(Boolean).map(Number) } : null
    },
  },
]

BOSS.push({
  // stanchezza: oltre exhaustAfter × secondi della lotta il boss subisce danno × exhaustBase^(t / exhaustSecs)
  name: 'stanchezza',
  find(code) {
    const m = re(String.raw`fightT-this\.fightSecs\*${N};return ${V}>0\?Math\.min\([\de.+]+,${N}\*\*\(${V}\/${N}\)\):1`).exec(code)
    return m ? { exhaustAfter: Number(m[1]), exhaustBase: Number(m[2]), exhaustSecs: Number(m[3]) } : null
  },
})

/** Fine della classe che contiene la posizione `at`: la prossima definizione di classe o la fine del testo. */
function classBody(code: string, at: number): string {
  const start = code.lastIndexOf('=class{', at)
  const next = code.slice(at).search(/[,;\s][\w$]+=class( extends [\w$]+)?\{/)
  return code.slice(start < 0 ? at : start, next < 0 ? code.length : at + next)
}

type StrikeParts = BossStrikeDef & { contact: number[] }
const STRIKES: Probe<StrikeParts>[] = [
  {
    // danno di un boss alla comparsa: il primo caso della catena di moltiplicatori del danno (boss)
    name: 'danno del boss',
    find(code) {
      const m = re(String.raw`\(${N}\+${V}\.atk\/${N}\+${V}\.spa\/${N}\)\*${V}\*\(${V}\?${N}:`).exec(code)
      return m ? { bossDmg: Number(m[4]) } : null
    },
  },
  {
    // colpi del moveset comune dei boss: danno × moltiplicatore, minimo (frazione dei PS) e tetto del colpo
    name: 'colpi',
    find(code) {
      const f = re(String.raw`strike\(e,t,n=(${V})\)\{let r=this\.run,i=r\.player,a=r\.enemies;return i\.hurt\(a\.dmg\[e\]\*t\*r\.diff\.enemyDamage,[^,]+,-1,[^,]+,[^,]+,!1,(\.?\d[\d.]*|${V}),e,(${V})\(r,n\)\)`).exec(code)
      if (!f) return null
      // costante con nome o numero scritto nel testo
      const value = (x: string) => (/^[.\d]/.test(x) ? Number(x) : constOf(code, x))
      const floor0 = value(f[1]!), cap = value(f[2]!)
      const rule = re(String.raw`[,;\s]${esc(f[3]!)}=\(e,t\)=>\(\{floor:t>=${N}\?t:t\*\(${V}\.strike\[e\.tier\]\?\?1\)`).exec(code)
      if (floor0 === null || cap === null || !rule) return null
      // schivate sui colpi: la regola dei colpi passa anche un fattore della schivata (costante o numero)
      const ev = re(String.raw`[,;\s]${esc(f[3]!)}=\(e,t\)=>\(\{floor:[^}]*?,evade:(${V}|\.?\d[\d.]*)\}\)`).exec(code)
      const evade = ev ? value(ev[1]!) : null
      if (evade === null) return null
      const body = classBody(code, f.index)
      const prop = (k: string) => { const p = new RegExp(String.raw`C\(this,\`${k}\`,${N}\)`).exec(body); return p ? Number(p[1]) : null }
      const hits: number[][] = []
      for (const c of body.matchAll(new RegExp(String.raw`this\.strike\(${V},(?:${N}|this\.(\w+))(?:,${N})?\)`, 'g'))) {
        const mult = c[1] !== undefined ? Number(c[1]) : prop(c[2]!)
        if (mult === null) continue
        const floor = c[3] !== undefined ? Number(c[3]) : floor0
        if (!hits.some(h => h[0] === mult && h[1] === floor)) hits.push([mult, floor, cap])
      }
      return hits.length ? { hits, bigFloor: Number(rule[1]), evade } : null
    },
  },
  {
    // contatto con un boss: tetto del colpo e minimo (frazione dei PS) × moltiplicatore del livello
    name: 'contatto',
    find(code) {
      const m = re(String.raw`\?${N}:${V};${V}\.hurt\(this\.dmg\[${V}\]\*\(this\.charm\[${V}\]>0\?${N}:1\)\*${V}\.diff\.enemyDamage,this\.type0\(${V}\),${V},NaN,NaN,!1,${V},${V},${V}&4\?\{floor:${N}\*`).exec(code)
      return m ? { contact: [1, Number(m[3]), Number(m[1])] } : null
    },
  },
  {
    // ferita dopo un colpo dei boss: secondi per livello di difficoltà e fattore delle cure intanto
    name: 'ferita',
    find(code) {
      const t = re(String.raw`[{,]wound:\[${L}\]`).exec(code)
      return t ? { wound: list(t[1]!) } : null
    },
  },
  {
    name: 'cure ferita',
    find(code) {
      const h = re(String.raw`\*\(this\.woundT>0\?${N}:1\)\*this\.run\.seals\.healMul\(\)`).exec(code)
      return h ? { woundHeal: Number(h[1]) } : null
    },
  },
  {
    // moltiplicatore del minimo per livello di difficoltà (tabella dei livelli)
    name: 'livelli',
    find(code) {
      const m = re(String.raw`[{,]strike:\[${L}\],`).exec(code)
      return m && re(String.raw`[{,]strikeSanctuary:\[`).test(code) ? { strikeTier: list(m[1]!) } : null
    },
  },
  {
    // il minimo del colpo cala con la parte di danno assorbita (armatura, tipi…): × (1 − k × assorbito)
    name: 'minimo',
    find(code) {
      const m = re(String.raw`${V}\.floor&&\(${V}=Math\.max\(${V},this\.maxHp\*${V}\.floor\*\(1-(${V})\*`).exec(code)
      const k = m ? constOf(code, m[1]!) : null
      return k === null ? null : { floorMitigation: k }
    },
  },
]

const ENDLESS: Probe<EndlessDef>[] = [
  {
    // orologio, curve di cataclisma e apocalisse, rendita, cure, crollo
    name: 'orologio',
    find(code) {
      const k = String.raw`${V}=e=>\{let t=${V}\(e\);return ${N}\*\*${V}\(e,${V}\.cataclysm\)\*${N}\*\*t\*${N}\*\*\(t\*t\)\}`
      const m = re(String.raw`=\{cataclysm:${N},apocalypse:${N}\},${V}=e=>\{let t=Math\.max\(0,e\)\/60;return t<=${N}\?t:${N}\+${N}\*\(t-${N}\)\},${V}=e=>${V}\(e,${V}\.apocalypse\),${k},${k},${V}=e=>1\+${N}\*${V}\(e\),${V}=e=>${V}\(${V}\(e\)\*60\)\*\(e>=${V}\.apocalypse\?${N}:e>=${V}\.cataclysm\?${N}:1\),${V}=e=>Math\.max\(${N},1-${N}\*${V}\(e\)\),${V}=\{rescues:${N},[^}]*?collapse:${N},collapseEnd:${N}`).exec(code)
      if (!m) return null
      const n = (i: number) => Number(m[i])
      return {
        cataclysm: n(1), apocalypse: n(2), clockKnee: n(3), clockSlope: n(5),
        hpKCata: n(7), hpKApoc: n(8), hpKApoc2: n(9), dmgKCata: n(10), dmgKApoc: n(11), dmgKApoc2: n(12),
        incomeApoc: n(14), incomeCata: n(15), healMin: n(16), healRate: n(17), collapse: n(19), collapseEnd: n(20),
      }
    },
  },
  {
    // tempo virtuale, rendita con rampa, curve di vita e danno
    name: 'curve',
    find(code) {
      const m = re(String.raw`${V}=e=>e<${N}\?e:${N}\+${N}\*\(e-${N}\),${V}=e=>${V}\(${V}\(e\)\)\*\(1\+Math\.min\(${N},e\/${N}\)\),${V}=\(e,t\)=>t\*\*\+Math\.max\(0,e-${N}\),${V}=e=>\{let t=Math\.max\(0,e-${N}\);return\(1\+${N}\*e\+${N}\*t\*t\+${N}\*e\*e\*e\)\*${V}\(e,${N}\)\*${N}\*\*Math\.max\(0,e-${V}\.night\/60\)\},${V}=e=>\(1\+${N}\*e\)\*\(1\+${N}\*e\)\*${V}\(e,${N}\)\*${N}\*\*Math\.max\(0,e-${V}\.night\/60\)`).exec(code)
      if (!m) return null
      const n = (i: number) => Number(m[i])
      return {
        vtKnee: n(1), vtSlope: n(3), incomeRamp: n(5), incomeRampSecs: n(6), growFrom: n(7),
        hpQuadDelay: n(8), hpLin: n(9), hpQuad: n(10), hpCube: n(11), hpGrow: n(12), hpNight: n(13),
        dmgLin: n(14), dmgLin2: n(15), dmgGrow: n(16), dmgNight: n(17),
      }
    },
  },
  {
    // calo delle cure della modalità senza fine con l'orologio (oltre un minuto, fino a un minimo)
    name: 'cure tardive',
    find(code) {
      const m = re(String.raw`${V}=e=>Math\.max\(${N},1-${N}\*Math\.max\(0,e-${N}\)\),${V}=\{milestone:`).exec(code)
      return m ? { healDecayFloor: Number(m[1]), healDecayRate: Number(m[2]), healDecayFrom: Number(m[3]) } : null
    },
  },
  {
    name: 'notte',
    find(code) {
      const m = /\{milestone:\d+,phases:\[[\d.,]+\],night:(\d+)\}/.exec(code)
      return m ? { night: Number(m[1]) } : null
    },
  },
  {
    // direttore della modalità senza fine: tetto dei vivi e probabilità di élite
    name: 'direttore',
    find(code) {
      const cap = re(String.raw`\.clock\/60;this\.caps\(Math\.round\(\(${N}\+${V}\*${N}\+\(${V}\/60\)\*\*2\*${N}\)\*\(1\+${N}\*${V}\)\)\)`).exec(code)
      const el = re(String.raw`\?Math\.min\(${N},${N}\+${V}\.clock\/60\*${N}\)\*${V}\.curse\.elite`).exec(code)
      return cap && el ? { capMin: Number(cap[4]), eliteMax: Number(el[1]), eliteBase: Number(el[2]), eliteMin: Number(el[3]) } : null
    },
  },
]

const OVERTIME_KEYS = ['roundSecs', 'maxRounds', 'rate0', 'rateGrow', 'rateMax', 'amountMax', 'bodies', 'weightSecs', 'weightMax',
  'hpPerMin', 'dmgPerMin', 'late', 'lateHp', 'lateDmg', 'eliteEvery', 'elites0', 'eliteGrow', 'drainFrom', 'healEnd', 'healFloor'] as const

const OVERTIME: Probe<OvertimeDef>[] = [
  {
    // tabella della Prórroga (oggetto con roundSecs, maxRounds, mult…)
    name: 'tabella',
    find(code) {
      // l'oggetto contiene un sotto-oggetto (polvere): se ne ammette uno annidato
      const m = /\{roundSecs:(?:[^{}]|\{[^{}]*\})*\}/.exec(code)
      if (!m) return null
      const out: Record<string, number | number[]> = {}
      for (const x of m[0].matchAll(/[{,](\w+):(\[[\d.,]+\]|\d*\.?\d+)/g)) out[x[1]!] = x[2]!.startsWith('[') ? list(x[2]!.slice(1, -1)) : Number(x[2])
      if (!Array.isArray(out.mult) || OVERTIME_KEYS.some(k => typeof out[k] !== 'number')) return null
      return { mult: out.mult, ...Object.fromEntries(OVERTIME_KEYS.map(k => [k, out[k] as number])) }
    },
  },
  {
    // vita dei nemici della Prórroga: vita del direttore × k × curva del tempo
    name: 'vita',
    find(code) {
      const m = re(String.raw`\.hpMult\(\)\*${N}\*${V}\(this\.secs\)`).exec(code)
      return m ? { hpMul: Number(m[1]) } : null
    },
  },
]

function run<T>(probes: Probe<T>[], files: Record<string, string>, block: string, missing: string[], sources: Record<string, string>): T | null {
  const out: Partial<T> = {}
  let ok = true
  for (const p of probes) {
    let hit: Partial<T> | null = null
    for (const [name, code] of Object.entries(files)) { hit = p.find(code); if (hit) { sources[`${block}.${p.name}`] = name; break } }
    if (hit) Object.assign(out, hit)
    else { ok = false; missing.push(`${block}.${p.name}`) }
  }
  return ok ? (out as T) : null
}

/** Cerca lotte con i boss, modalità senza fine e Prórroga nei bundle (`files`: nome → testo). */
export function findRunModes(files: Record<string, string>): ModesResult {
  const missing: string[] = []
  const sources: Record<string, string> = {}
  return {
    bossFights: run(BOSS, files, 'boss', missing, sources),
    bossStrikes: (() => {
      const r = run(STRIKES, files, 'colpi dei boss', missing, sources)
      if (!r) return null
      const { contact, hits, ...rest } = r
      return { ...rest, hits: [...hits, contact] }
    })(),
    endless: run(ENDLESS, files, 'senza fine', missing, sources),
    overtime: run(OVERTIME, files, 'Prórroga', missing, sources),
    missing, sources,
  }
}
