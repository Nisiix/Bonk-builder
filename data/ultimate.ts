/**
 * Ultimate (tasto R): numeri letti dai bundle del gioco v0.10.42, riscritti con parole nostre.
 *
 * Carica (0 → 1):
 * - da sola: 1/95 al secondo, ferma mentre la Ultimate è attiva;
 * - bajas: jefe +0,2; Alfa, Dominante o Invocatore +0,08; élite +0,03; nemico comune +0,004, ma i nemici comuni
 *   danno al più 0,024 al secondo (una riserva che si ricarica di 0,024 al secondo);
 * - tutto × velocità della carica = (Rocío Bondad ×1,4) × (Poké Flauta ×1,25) × (passiva Bendición Lunar ×1,3)
 *   × (1 + bonus di Laboratorio e Amicizia) × (Reloj de Arena Roto ×1,15);
 * - Reloj del Bosque: +0,2 di carica ogni 15 s, fuori dalla velocità della carica.
 *
 * Lancio: danno di base 40 × (1 + 0,1 × livello) × moltiplicatore della zona (1; 1,8; 3,2; 4 per le zone 1–4)
 * × (1 + 0,15 × stadio), stadio = min(2, stadio evolutivo + crescita). Durante la Ultimate sei invulnerabile per la
 * sua durata + 0,6 s. Ogni colpo della Ultimate è un multiplo del danno di base (`mul` sotto).
 *
 * La Ultimate dipende dalla specie del roster (gli iniziali hanno la loro, a tre stadi) o dal primo tipo; le
 * Ultimate di tipo sono quelle degli iniziali dello stesso tipo, quindi il motore usa quella del primo tipo.
 */
import type { MoveClass, PkType } from '../src/engine/types'

export const ULT_BASE = 40
export const ULT_PER_LEVEL = 0.1
export const ULT_PER_STAGE = 0.15
export const ULT_MAX_STAGE = 2
/** Secondi per la carica piena senza bajas. */
export const ULT_PASSIVE_SECS = 95
/** Carica massima al secondo dai nemici comuni (riserva). */
export const ULT_COMMON_CAP = 0.024
/** Invulnerabilità oltre la durata della Ultimate. */
export const ULT_IFRAMES_EXTRA = 0.6
/** Moltiplicatore del danno per zona (gioco: zone 1, 2, 3, 4). Anche i colpi periodici delle passive lo usano. */
export const ZONE_DMG_MUL = [1, 1.8, 3.2, 4] as const

/**
 * Ultimate di un tipo: durata (s), classe, e somma dei moltiplicatori dei colpi su un nemico comune nella sua
 * portata (`mob`) e sul jefe (`boss`). `read: false` per le Ultimate il cui codice non permette di contare i colpi
 * (onde e tornado che durano: Acqua, Volante, Coleottero): lì il motore usa la media delle altre.
 * Conteggi del motore (stima): le cadute mirate (stelle, rocce, comete, pugni…) colpiscono un nemico comune una
 * volta; sul jefe ne cade un terzo (ULT_BOSS_SHARE: il resto va sui nemici intorno); gli anelli e le onde colpiscono
 * tutti nella portata; le pozze di veleno contano metà della loro durata.
 */
export interface UltType { dur: number; cls: MoveClass; mob: number; boss: number; read: boolean }
export const ULT_BOSS_SHARE = 1 / 3

const strikes = (n: number, mul: number) => n * mul * ULT_BOSS_SHARE

export const ULT_BY_TYPE: Readonly<Record<PkType, UltType>> = {
  // onda d'urto 12 m ×2,2, poi 8 stelle ×1,1
  normal: { dur: 1.8, cls: 'physical', mob: 2.2 + 1.1, boss: 2.2 + strikes(8, 1.1), read: true },
  // sei crepe ×1,1 (una per nemico) e anello di fiamme 10 m ×1,4
  fire: { dur: 1.8, cls: 'special', mob: 1.1 + 1.4, boss: 1.1 + 1.4, read: true },
  water: { dur: 1.6, cls: 'special', mob: 0, boss: 0, read: false },
  // otto radici ×1,1 e spore ×0,3 (Ultimate dell'iniziale Erba al secondo stadio)
  grass: { dur: 2, cls: 'special', mob: 1.1 + 0.3, boss: 1.1 + 0.3, read: true },
  // fulmini ×1,1 e tre tuoni enormi ×2,2 (iniziale Elettro, primo stadio)
  electric: { dur: 2.6, cls: 'special', mob: 2.2, boss: 3 * 2.2, read: true },
  // spirale di cristalli: circa un colpo e mezzo da ×0,55 a nemico, poi congela tutto in 14 m
  ice: { dur: 1.8, cls: 'special', mob: 0.55 * 1.5, boss: 0.55 * 2, read: true },
  // dodici pugni ×1,3 e onda 10 m ×1,4
  fighting: { dur: 2, cls: 'physical', mob: 1.3 + 1.4, boss: 1.4 + strikes(12, 1.3), read: true },
  // dodici colate ×1,2 e pozze 4 s che fanno 0,15 ogni 0,2 s (metà del tempo dentro)
  poison: { dur: 1.8, cls: 'special', mob: 1.2 + 1.5, boss: strikes(12, 1.2) + 1.5, read: true },
  // otto crepe ×1,6 e onda 6 m ×1,2 (iniziale Terra, secondo stadio)
  ground: { dur: 2.4, cls: 'physical', mob: 1.6 + 1.2, boss: 1.6 + 1.2, read: true },
  flying: { dur: 2.2, cls: 'special', mob: 0, boss: 0, read: false },
  // fino a 14 nemici in 15 m: colonna ×1,5 ad area
  psychic: { dur: 1.8, cls: 'special', mob: 1.5, boss: 1.5, read: true },
  bug: { dur: 1, cls: 'physical', mob: 0, boss: 0, read: false },
  // dodici rocce ×1,4
  rock: { dur: 1.8, cls: 'physical', mob: 1.4, boss: strikes(12, 1.4), read: true },
  // spirale di fantasmi: ogni nemico una volta ×1,4
  ghost: { dur: 2.2, cls: 'special', mob: 1.4, boss: 1.4, read: true },
  // dieci comete ×1,5
  dragon: { dur: 2, cls: 'special', mob: 1.5, boss: strikes(10, 1.5), read: true },
  // fino a 30 nemici in 15 m: taglio ×1,6 (i comuni sotto il 15% dei PS cadono)
  dark: { dur: 1.6, cls: 'physical', mob: 1.6, boss: 1.6, read: true },
  // dieci pugni d'acciaio ×1,5
  steel: { dur: 1.8, cls: 'physical', mob: 1.5, boss: strikes(10, 1.5), read: true },
  // otto raggi di luna ×1,5
  fairy: { dur: 1.8, cls: 'special', mob: 1.5, boss: strikes(8, 1.5), read: true },
}

/** Ultimate del tipo, con la media delle Ultimate lette per quelle non contabili. */
export function ultOf(type: PkType): UltType {
  const u = ULT_BY_TYPE[type] ?? ULT_BY_TYPE.normal
  if (u.read) return u
  const read = Object.values(ULT_BY_TYPE).filter(x => x.read)
  const avg = (f: (x: UltType) => number) => read.reduce((a, x) => a + f(x), 0) / read.length
  return { ...u, mob: avg(x => x.mob), boss: avg(x => x.boss) }
}
