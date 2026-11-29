import { describe, expect, it } from 'vitest'
import { withoutLevels } from '../../src/ui/plainText'

describe('withoutLevels', () => {
  it.each([
    ['Evolve in Croconaw al Nv. 18.', 'Evolve in Croconaw.'],
    ['Forma a fine fase: Croconaw (evolve in Feraligatr al Nv. 30).', 'Forma a fine fase: Croconaw (evolve in Feraligatr).'],
    ['Unione Pistolacqua + Morso alla Macchina di Bill della zona (una per zona; le due mosse al Nv. 5).', 'Unione Pistolacqua + Morso alla Macchina di Bill della zona (una per zona).'],
    ['Nv. 5 (5 scelte di livello) · +18% punteggio KO', '+18% punteggio KO'],
    ['Nv. 1 (1 scelta di livello) · +2,0% punteggio KO', '+2,0% punteggio KO'],
    ['Zona 1: vai subito all\'altare (circa 12 s) e sveglia il guardiano; lotta di circa 40 s.', 'Zona 1: vai subito all\'altare (circa 12 s) e sveglia il guardiano.'],
    ['Build finale: quella che hai all\'ingresso del santuario (Nv. 17); leggendario in circa 60 s.', 'Build finale: quella che hai all\'ingresso del santuario.'],
    ['Vendi Monetamuleto da Meowth: serve il posto per gli strumenti della build.', 'Vendi Monetamuleto da Meowth: serve il posto per gli strumenti della build.'],
  ])('%s', (input, out) => expect(withoutLevels(input)).toBe(out))
})
