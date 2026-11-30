import { z } from 'zod'

/** Schema di una build salvata (app e classifica). */
export const buildSchema = z.object({
  monKey: z.string(),
  level: z.number(),
  moves: z.array(z.string()),
  unions: z.array(z.tuple([z.string(), z.string()])),
  items: z.record(z.string(), z.number()),
  relics: z.array(z.string()),
  /** Vitamina (chiave della tabella del gioco) → livelli. */
  vitamins: z.record(z.string(), z.number()),
  map: z.string().optional(),
  difficulty: z.number().int().min(0).optional(),
  labMax: z.boolean().optional(),
  fusionStars: z.record(z.string(), z.number()).optional(),
  moveLevels: z.record(z.string(), z.number()).optional(),
  /** Benedizioni attese per tratto della partita (facoltative: le build salvate prima non le hanno). */
  blessings: z.array(z.object({
    keys: z.record(z.string(), z.number()),
    porygon: z.object({ gain: z.record(z.string(), z.number()), loss: z.record(z.string(), z.number()) }).optional(),
  })).optional(),
  /** Elementi della mappa scelti per tratto (facoltativi: le build salvate prima del Round 13 non li hanno). */
  mapPicks: z.array(z.object({
    ditto: z.array(z.string()).optional(),
    gengar: z.number().optional(),
    cursedAltar: z.number().optional(),
    cursedBalls: z.number().optional(),
    fossil: z.enum(['helix', 'dome', 'amber']).optional(),
    dome: z.record(z.string(), z.number()).optional(),
    cages: z.number().optional(),
    rhydon: z.number().optional(),
    challenges: z.number().optional(),
    power: z.number().optional(),
    gifts: z.record(z.string(), z.number()).optional(),
  })).optional(),
})
