import { describe, expect, it } from 'vitest'
import { splitPhaseNotes, stableOrder } from '../../src/ui/phaseNotes'

describe('note delle fasi per tipologia', () => {
  it('divide elementi della mappa, evoluzione, mosse, Unioni, strumenti e il resto', () => {
    const n = splitPhaseNotes([
      'Build finale: strumenti, Reliquie e mosse completi all\'inizio della zona 3.',
      'Evolve in Bayleef.',
      'Forma a fine fase: Bayleef (evolve in Meganium).',
      'Unione Radicalbero + Erbapatto alla Macchina di Bill della zona (una per zona).',
      'Ditto della zona: copia Miracolseme, poi Pietralbore.',
      'Altare di Gengar della zona: prendilo.',
      'Grido di Rhydon in questo tratto: 3 grida prima del guardiano.',
      'Mossa solo per questa fase: dimentica Meloderba da Hypno nella zona 3 (una mossa per zona, a pagamento) per far posto alla build dopo.',
      'Tieni Moneta Amuleto finché c\'è posto; vendilo da Meowth prima della zona 3.',
      'Zona 1: vai subito all\'altare (circa 40 s) e sveglia il guardiano.',
    ])
    expect(n.map).toEqual([
      { name: 'Ditto', action: 'Copia Miracolseme, poi Pietralbore' },
      { name: 'Altare di Gengar', action: 'Prendilo' },
      { name: 'Grido di Rhydon', action: '3 grida prima del guardiano' },
    ])
    expect(n.evolution).toEqual(['Evolve in Bayleef', 'Forma a fine fase: Bayleef (evolve in Meganium)'])
    expect(n.unions).toHaveLength(1)
    expect(n.moves[0]).toContain('Hypno')
    expect(n.items[0]).toContain('Meowth')
    expect(n.other).toHaveLength(2)
    expect(n.other[1]).toMatch(/^Zona 1:/)
  })

  it('tiene le voci alla stessa riga tra le fasi e mette in fondo le nuove', () => {
    const seen: string[] = []
    expect(stableOrder(['a', 'b', 'c'], seen)).toEqual(['a', 'b', 'c'])
    expect(stableOrder(['c', 'd', 'a'], seen)).toEqual(['a', 'c', 'd'])
    expect(stableOrder(['d', 'b'], seen)).toEqual(['b', 'd'])
  })
})
