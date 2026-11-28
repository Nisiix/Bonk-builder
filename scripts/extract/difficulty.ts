/**
 * Livelli di difficoltà della partita classica letti come TESTO dai bundle (mai eseguito), come il direttore:
 * - la tabella per livello (liste di 3 valori sotto chiavi stabili: hp, dmg, speed, amount, cap, elite…);
 * - l'oggetto `diff` della partita, che lega vita, danno, velocità e quantità dei nemici a quella tabella e dà
 *   i moltiplicatori di esperienza e polvere di stelle (1 + livello × k);
 * - i nomi spagnoli dei livelli (tradotti poi con il dizionario del gioco).
 * Se un pezzo manca le difficoltà non vengono scritte e l'estrazione lo segnala: niente numeri inventati.
 */
import type { DifficultyDef } from '../../src/engine/types'

const N = String.raw`(\d*\.?\d+)`
const V = String.raw`[\w$]+`
const list = (s: string) => s.split(',').filter(Boolean).map(Number)

/** Chiavi della tabella per livello lette (late e lateEnd sono nel direttore; le altre chiavi non sono usate). */
const TABLE_KEYS = ['hp', 'dmg', 'speed', 'amount', 'cap', 'elite', 'events', 'early'] as const

export interface DifficultyResult { difficulties: DifficultyDef[] | null; missing: string[]; sources: Record<string, string> }

function table(code: string): Record<string, number[]> | null {
  const m = /\{hp:\[[\d.,]+\],dmg:\[[^{}]*?lateEnd:\[[\d.,]+\][^{}]*\}/.exec(code)
  if (!m) return null
  const out: Record<string, number[]> = {}
  for (const x of m[0].matchAll(/[{,](\w+):\[([\d.,]+)\]/g)) out[x[1]!] = list(x[2]!)
  return out
}

function diffObject(code: string): { xpMult: number; stardust: number } | null {
  const m = new RegExp(String.raw`\.diff=\{enemyHp:${V}\.hp\[${V}\]\?\?1,enemyDamage:${V}\.dmg\[${V}\]\?\?1,enemySpeed:${V}\.speed\[${V}\]\?\?1,enemyAmount:${V}\.amount\[${V}\]\?\?1,xp:1,xpMult:1\+${V}\*${N},stardust:1\+${V}\*${N}\}`).exec(code)
  return m ? { xpMult: Number(m[1]), stardust: Number(m[2]) } : null
}

function names(code: string): string[] | null {
  const m = new RegExp(String.raw`\[${V}\(\`([^\`]+)\`\),${V}\(\`([^\`]+)\`\),${V}\(\`([^\`]+)\`\)\]\[${V}\.tier\]`).exec(code)
  return m ? [m[1]!, m[2]!, m[3]!] : null
}

/** Cerca i livelli di difficoltà nei bundle (`files`: nome → testo). */
export function findDifficulties(files: Record<string, string>): DifficultyResult {
  const sources: Record<string, string> = {}
  const first = <T>(what: string, f: (code: string) => T | null): T | null => {
    for (const [name, code] of Object.entries(files)) { const r = f(code); if (r) { sources[what] = name; return r } }
    return null
  }
  const tab = first('tabella', table)
  const diff = first('diff', diffObject)
  const nm = first('nomi', names)
  const missing: string[] = []
  if (!tab) missing.push('tabella')
  else for (const k of TABLE_KEYS) if (!tab[k]?.length) missing.push(`tabella.${k}`)
  if (!diff) missing.push('diff')
  if (!nm) missing.push('nomi')
  if (missing.length || !tab || !diff || !nm) return { difficulties: null, missing, sources }
  const n = Math.min(nm.length, ...TABLE_KEYS.map(k => tab[k]!.length))
  const at = (k: typeof TABLE_KEYS[number], i: number) => tab[k]![i]!
  const difficulties: DifficultyDef[] = []
  for (let i = 0; i < n; i++) {
    difficulties.push({
      tier: i, name: nm[i]!,
      enemyHp: at('hp', i), enemyDmg: at('dmg', i), enemySpeed: at('speed', i), enemyAmount: at('amount', i),
      cap: at('cap', i), elite: at('elite', i), events: at('events', i), eventsEarly: at('early', i),
      xpMult: 1 + i * diff.xpMult, stardust: 1 + i * diff.stardust,
    })
  }
  return { difficulties, missing, sources }
}
