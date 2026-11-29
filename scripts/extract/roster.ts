/**
 * Roster giocabile letto dal testo dei bundle (senza eseguirli). Dalla v0.10.45 le voci `{id, passive, kit, …}` stanno
 * in array privati di un modulo (math-*), fuori dalle esportazioni: la visita dei valori esportati non le vede. Qui si
 * analizza il codice con il parser di TypeScript e si prendono i letterali oggetto con id intero, passiva e kit di
 * stringhe (come isRosterEntry), ovunque siano. Degli altri campi restano quelli scritti come letterali (evoLevels,
 * evoLevel, branch per i livelli di evoluzione); quelli calcolati (nomi tradotti, sfide) si lasciano fuori.
 */
import ts from 'typescript'

export interface RosterEntry { id: number; passive: string; kit: string[]; [field: string]: unknown }

const NOT_LITERAL = Symbol('non letterale')

/** Valore di un letterale (numeri, stringhe, !0/!1, void 0, null, array e oggetti di letterali); NOT_LITERAL per il resto. */
function staticValue(e: ts.Expression): unknown {
  if (ts.isParenthesizedExpression(e)) return staticValue(e.expression)
  if (ts.isNumericLiteral(e)) return Number(e.text)
  const t = literalText(e)
  if (t !== null) return t
  if (e.kind === ts.SyntaxKind.TrueKeyword) return true
  if (e.kind === ts.SyntaxKind.FalseKeyword) return false
  if (e.kind === ts.SyntaxKind.NullKeyword) return null
  if (ts.isVoidExpression(e)) return undefined
  if (ts.isPrefixUnaryExpression(e)) {
    const v = staticValue(e.operand)
    if (v === NOT_LITERAL) return NOT_LITERAL
    if (e.operator === ts.SyntaxKind.ExclamationToken) return !v
    if (e.operator === ts.SyntaxKind.MinusToken && typeof v === 'number') return -v
    return NOT_LITERAL
  }
  if (ts.isArrayLiteralExpression(e)) {
    const out: unknown[] = []
    for (const x of e.elements) { const v = staticValue(x); if (v === NOT_LITERAL) return NOT_LITERAL; out.push(v) }
    return out
  }
  if (ts.isObjectLiteralExpression(e)) return objectValue(e)
  return NOT_LITERAL
}

/** Campi letterali di un oggetto (gli altri si lasciano fuori). */
function objectValue(o: ts.ObjectLiteralExpression): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const p of o.properties) {
    if (!ts.isPropertyAssignment(p)) continue
    const k = propName(p.name)
    if (k === null) continue
    const v = staticValue(p.initializer)
    if (v !== NOT_LITERAL) Object.defineProperty(out, k, { value: v, enumerable: true, writable: true, configurable: true })
  }
  return out
}

/** Testo di un letterale stringa o template senza sostituzioni; null per il resto. */
function literalText(e: ts.Expression): string | null {
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return e.text
  if (ts.isParenthesizedExpression(e)) return literalText(e.expression)
  return null
}

function propName(n: ts.PropertyName): string | null {
  if (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n)) return n.text
  return null
}

/** Voce del roster da un letterale oggetto, o null se non ha la forma (id intero, passiva, kit di stringhe, niente key). */
function entryOf(o: ts.ObjectLiteralExpression): RosterEntry | null {
  if (o.properties.some(p => p.name && propName(p.name as ts.PropertyName) === 'key')) return null
  const v = objectValue(o)
  const { id, passive, kit } = v
  if (typeof id !== 'number' || !Number.isInteger(id) || typeof passive !== 'string' || !passive) return null
  if (!Array.isArray(kit) || !kit.length || !kit.every(x => typeof x === 'string' && x.length)) return null
  return v as RosterEntry
}

/** Voci del roster scritte come letterali nel codice (la prima per id). */
export function findRosterEntries(code: string): RosterEntry[] {
  // filtro veloce: senza queste parole nel testo non c'è roster
  if (!code.includes('kit') || !code.includes('passive')) return []
  const sf = ts.createSourceFile('bundle.js', code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS)
  const out = new Map<number, RosterEntry>()
  const visit = (n: ts.Node): void => {
    if (ts.isObjectLiteralExpression(n)) {
      const e = entryOf(n)
      if (e) { if (!out.has(e.id)) out.set(e.id, e); return }
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return [...out.values()]
}

/** Roster da tutti i bundle (file → testo), nell'ordine dei nomi: la prima voce per id vince. */
export function findRoster(files: Record<string, string>): { entries: RosterEntry[]; sources: string[] } {
  const out = new Map<number, RosterEntry>()
  const sources: string[] = []
  for (const f of Object.keys(files).sort()) {
    const found = findRosterEntries(files[f]!)
    if (!found.length) continue
    sources.push(f)
    for (const e of found) if (!out.has(e.id)) out.set(e.id, e)
  }
  return { entries: [...out.values()], sources }
}
