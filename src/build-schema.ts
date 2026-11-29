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
})
