import { lineUnlocks } from './learn'
import { FUSION_IS_ESTIMATED } from './combat'
import { economyOf, evaluate, scoreTotal } from './objectives'
import {
  MAX_ITEM_COPIES, MAX_RELICS, MOVE_SLOTS, MOVE_SLOTS_WITH_LAB, OBJECTIVE_LABEL, VITAMIN_MAX_LEVEL, fmtPct,
  buildPicks, levelUps, vitaminSlots,
} from './optimizer'
import type { Build, GameData, Objective } from './types'

/**
 * Offerta vista in partita. `key`: chiave mossa / strumento / Reliquia / vitamina (GameData.vitamins:
 * un'offerta = un livello); per le Unioni `"mossaA+mossaB"`.
 */
export interface Offer { kind: 'move' | 'item' | 'relic' | 'vitamin' | 'union'; key: string }

/**
 * Se `available` è false `gain` vale 0 ma NON è un punteggio: la UI deve basarsi su `available`
 * (le opzioni non disponibili sono sempre dopo tutte le disponibili) e `why` contiene il motivo.
 */
export interface AdviceResult { offer: Offer; available: boolean; reason?: string; gain: number; why: string }

const levelCount = (build: Build): number => Object.values(build.vitamins).reduce((a, n) => a + Math.max(0, n), 0)

type Applied = { after: Build; source: string } | { reason: string }

function apply(data: GameData, current: Build, offer: Offer, fourthSlot: boolean): Applied {
  const { key } = offer
  switch (offer.kind) {
    case 'item': {
      const it = data.items.find(i => i.key === key)
      if (!it) return { reason: `strumento sconosciuto: "${key}"` }
      const have = current.items[key] ?? 0
      if (have >= it.max) return { reason: `già al massimo di copie (${it.max})` }
      const total = Object.values(current.items).reduce((a, n) => a + n, 0)
      if (total >= MAX_ITEM_COPIES) return { reason: 'slot strumenti pieni' }
      return { after: { ...current, items: { ...current.items, [key]: have + 1 } }, source: key }
    }
    case 'move': {
      const mon = data.mons.find(m => m.key === current.monKey)
      if (!data.moves.some(m => m.key === key)) return { reason: `mossa sconosciuta: "${key}"` }
      if (current.moves.includes(key)) return { reason: 'mossa già posseduta' }
      const at = mon ? lineUnlocks(data, mon).get(key) : undefined
      if (at === undefined) return { reason: 'mossa non apprendibile da questo Pokémon' }
      if (at > current.level) return { reason: `mossa offerta dal Nv. ${at}` }
      if (current.moves.length >= (fourthSlot ? MOVE_SLOTS_WITH_LAB : MOVE_SLOTS)) return { reason: 'slot mosse pieni' }
      return { after: { ...current, moves: [...current.moves, key] }, source: key }
    }
    case 'relic': {
      if (!data.relics.some(r => r.key === key)) return { reason: `Reliquia sconosciuta: "${key}"` }
      if (current.relics.includes(key)) return { reason: 'Reliquia già posseduta' }
      if (current.relics.length >= MAX_RELICS) return { reason: `Reliquie piene (massimo ${MAX_RELICS})` }
      return { after: { ...current, relics: [...current.relics, key] }, source: key }
    }
    case 'union': {
      const parts = key.split('+')
      if (parts.length !== 2 || !parts[0] || !parts[1]) return { reason: `Unione non valida: "${key}"` }
      const [a, b] = parts
      if (a === b) return { reason: 'un\'Unione richiede due mosse diverse' }
      if (!current.moves.includes(a) || !current.moves.includes(b)) return { reason: 'una delle mosse non è posseduta' }
      if (current.unions.some(u => u.includes(a) || u.includes(b))) return { reason: 'una delle mosse è già in un\'Unione' }
      return { after: { ...current, unions: [...current.unions, [a, b]] }, source: key }
    }
    case 'vitamin': {
      const v = data.vitamins?.find(x => x.key === key)
      if (!v) return { reason: `vitamina sconosciuta: "${key}"` }
      const have = current.vitamins[key] ?? 0
      const slots = vitaminSlots(data, current.labMax)
      if (!have && Object.values(current.vitamins).filter(n => n > 0).length >= slots) return { reason: `slot vitamine pieni (${slots})` }
      if (have >= VITAMIN_MAX_LEVEL) return { reason: `vitamina già al livello massimo (${VITAMIN_MAX_LEVEL})` }
      // Le scelte spese per i livelli delle mosse e i ★ delle fusioni non sono più disponibili per le vitamine.
      const budget = Math.max(0, Math.min(slots * VITAMIN_MAX_LEVEL, levelUps(current.level) - buildPicks({ ...current, vitamins: {} })))
      if (levelCount(current) >= budget) return { reason: `livelli esauriti (${budget} con queste mosse al livello ${current.level})` }
      return { after: { ...current, vitamins: { ...current.vitamins, [key]: have + 1 } }, source: `vitamin:${key}` }
    }
  }
}

/** Applica un'offerta a `current` (mai modificata): la build risultante, o il motivo per cui non è disponibile. */
export { apply as applyOffer }

/**
 * Valuta ogni offerta come aggiunta a `current` (mai modificata). gain = scoreTotal(dopo) − scoreTotal(ora),
 * stessa scala dei passi dell'ottimizzatore: `why` mostra e^gain − 1 come "+X% punteggio <obiettivo>".
 * Effetti non modellati della sorgente: "non valutato: …" se il guadagno è nullo, altrimenti
 * la percentuale seguita da " · parte non valutata (…)" (mai mostrati come 0).
 * Ordine: disponibili per gain decrescente (pareggi: ordine delle offerte), poi le non disponibili.
 */
export function adviseOffer(data: GameData, current: Build, offers: Offer[], objective: Objective, fourthSlot: boolean): AdviceResult[] {
  const base = scoreTotal(current, data, objective)
  const label = OBJECTIVE_LABEL[objective]
  let econNow: ReturnType<typeof economyOf> | undefined
  const results = offers.map((offer): AdviceResult => {
    const a = apply(data, current, offer, fourthSlot)
    if ('reason' in a) return { offer, available: false, reason: a.reason, gain: 0, why: a.reason }
    const score = evaluate(a.after, data, objective)
    const gain = score.total - base
    const reasons: string[] = []
    for (const u of score.unmodeled) if (u.source === a.source && !reasons.includes(u.reason)) reasons.push(u.reason)
    let why: string
    if (reasons.length && Math.abs(gain) < 1e-9) why = `non valutato: ${reasons.join('; ')}`
    else {
      const note = offer.kind === 'union' && FUSION_IS_ESTIMATED ? ' (fusione stimata)'
        : offer.kind === 'vitamin' ? ' (rarità comune)' : score.estimatedSources.includes(a.source) ? ' (stima)' : ''
      why = `${fmtPct(gain)} punteggio ${label}${note}`
      if (reasons.length) why += ` · parte non valutata (${reasons.join('; ')})`
    }
    // Economia: non cambia il punteggio, ma può rendere la build raggiungibile (più Poké Ball o livelli nella partita stimata)
    if (score.economy.some(u => u.source === a.source) && score.econ) {
      econNow ??= economyOf(current, data, objective)
      const balls = score.econ.bought - (econNow?.bought ?? score.econ.bought)
      const levels = score.econ.level - (econNow?.level ?? score.econ.level)
      const short = econNow && (econNow.itemsNeeded > econNow.bought + econNow.free || econNow.level < current.level)
      const parts = [balls > 0 ? `+${balls} Poké Ball` : '', levels > 0 ? `+${levels} livelli` : ''].filter(Boolean)
      if (parts.length) why += ` · economia: ${parts.join(', ')} nella partita stimata${short ? ' (aiuta a completare la build)' : ''}`
    }
    return { offer, available: true, gain, why }
  })
  const order = new Map(results.map((r, i) => [r, i]))
  return [...results].sort((x, y) =>
    Number(y.available) - Number(x.available) || (x.available ? y.gain - x.gain : 0) || order.get(x)! - order.get(y)!)
}
