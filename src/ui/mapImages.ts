/**
 * Anteprime delle mappe, prese dal gioco (`assets/ui/maps/<mappa>.webp`, e per Torre, Terre selvagge e
 * Zona Safari l'immagine del loro evento). Sono immagini di Charcher: NON stanno nel repository. Si
 * scaricano in locale in `.cache/map-thumbs/` (cartella ignorata da git) e la build le incorpora se ci
 * sono. Senza file la tendina mostra al loro posto un riquadro con i colori dei tipi della mappa.
 */
const files = import.meta.glob<string>('/.cache/map-thumbs/*.webp', { eager: true, query: '?inline', import: 'default' })

const byKey = new Map(Object.entries(files).map(([path, url]) => [path.replace(/^.*\/([^/]+)\.webp$/, '$1'), url]))

export const mapImage = (key: string): string | undefined => byKey.get(key)
