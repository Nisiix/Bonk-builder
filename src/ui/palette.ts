import type { PkType } from '../engine/types'

export const INK = '#ffffff'
export const DARK_INK = '#1b2140'
export const TOKEN_PURPLE = '#7a5cff'
export const PANEL = '#1b2140'

export type PillColor = 'red' | 'green' | 'purple' | 'yellow'

/** Fondo e testo di ogni pillola: il testo è scelto per un contrasto >= 4.5:1. */
export const PILL: Record<PillColor, { fill: string; text: string }> = {
  red: { fill: '#ff5a5f', text: DARK_INK },
  green: { fill: '#3ecf8e', text: DARK_INK },
  // --purple (#7a5cff) non raggiunge 4.5:1 né con testo bianco (4.37) né scuro (3.59):
  // la pillola usa una variante appena più scura con testo bianco.
  purple: { fill: '#7054ff', text: INK },
  yellow: { fill: '#ffd23f', text: DARK_INK },
}

export const TYPE_COLORS: Record<PkType, { fill: string; text: string }> = {
  normal: { fill: '#b8b8a8', text: DARK_INK },
  fire: { fill: '#ff8a3a', text: DARK_INK },
  water: { fill: '#5ba7ff', text: DARK_INK },
  grass: { fill: '#5fd068', text: DARK_INK },
  electric: { fill: '#ffd23f', text: DARK_INK },
  ice: { fill: '#8be6ee', text: DARK_INK },
  fighting: { fill: '#f26a5f', text: DARK_INK },
  poison: { fill: '#c77be0', text: DARK_INK },
  ground: { fill: '#d9b062', text: DARK_INK },
  flying: { fill: '#a3b4ff', text: DARK_INK },
  psychic: { fill: '#ff6fa8', text: DARK_INK },
  bug: { fill: '#a8c937', text: DARK_INK },
  rock: { fill: '#c2b06a', text: DARK_INK },
  ghost: { fill: '#7a68c4', text: INK },
  dragon: { fill: '#5b4fe0', text: INK },
  dark: { fill: '#5a4a44', text: INK },
  steel: { fill: '#9fb2c4', text: DARK_INK },
  fairy: { fill: '#ffa6d9', text: DARK_INK },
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
