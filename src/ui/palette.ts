import type { PkType } from '../engine/types'

/**
 * Colori di base dello stile "Laboratorio da campo": carta millimetrata chiara, inchiostro verde scuro,
 * guscio corallo per le azioni principali e cobalto per le selezioni. I valori sono gli stessi di theme.css.
 */
export const INK = '#142824'
export const WHITE = '#ffffff'
export const SURFACE = '#ffffff'
export const PAPER = '#e9efe9'
export const GOOD = '#13805a'
export const BAD = '#c3361f'
export const SCREEN = '#0f2c27'
export const SCREEN_INK = '#d6f5e3'

export type PillColor = 'primary' | 'secondary' | 'quiet'

/** Fondo e testo di ogni pulsante: il testo è scelto per un contrasto >= 4.5:1. */
export const PILL: Record<PillColor, { fill: string; text: string }> = {
  primary: { fill: '#d93a26', text: WHITE },
  secondary: { fill: '#2a4dd8', text: WHITE },
  quiet: { fill: SURFACE, text: INK },
}

export const TYPE_COLORS: Record<PkType, { fill: string; text: string }> = {
  normal: { fill: '#c4c1b0', text: INK },
  fire: { fill: '#ff8a3a', text: INK },
  water: { fill: '#5ba7ff', text: INK },
  grass: { fill: '#5fd068', text: INK },
  electric: { fill: '#ffd23f', text: INK },
  ice: { fill: '#8be6ee', text: INK },
  fighting: { fill: '#f26a5f', text: INK },
  poison: { fill: '#c77be0', text: INK },
  ground: { fill: '#d9b062', text: INK },
  flying: { fill: '#a3b4ff', text: INK },
  psychic: { fill: '#ff6fa8', text: INK },
  bug: { fill: '#a8c937', text: INK },
  rock: { fill: '#c2b06a', text: INK },
  ghost: { fill: '#6a58b4', text: WHITE },
  dragon: { fill: '#4b3fd0', text: WHITE },
  dark: { fill: '#5a4a44', text: WHITE },
  steel: { fill: '#9fb2c4', text: INK },
  fairy: { fill: '#ffa6d9', text: INK },
}

function lin(c: number): number {
  const s = c / 255
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}
export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16)
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255)
}
/** Rapporto di contrasto WCAG 2.x tra due colori #rrggbb. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
