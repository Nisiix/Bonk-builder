/**
 * Anteprime delle mappe, prese dal gioco (`assets/ui/maps/<mappa>.webp`, e per Torre, Terre selvagge e
 * Zona Safari l'immagine del loro evento). Sono immagini di Charcher: NON stanno nel repository. Si
 * scaricano in locale in `.cache/maps/` (originali) e, se possibile, si riducono in `.cache/map-thumbs/`
 * (360×200); entrambe le cartelle sono ignorate da git e la build incorpora le miniature, oppure gli
 * originali. Senza file la tendina mostra al loro posto un riquadro con i colori dei tipi della mappa.
 */
const originals = import.meta.glob<string>('/.cache/maps/*.{webp,jpg}', { eager: true, query: '?inline', import: 'default' })
const thumbs = import.meta.glob<string>('/.cache/map-thumbs/*.webp', { eager: true, query: '?inline', import: 'default' })

const keyOf = (path: string) => path.replace(/^.*\/([^/]+)\.\w+$/, '$1')
const byKey = new Map([...Object.entries(originals), ...Object.entries(thumbs)].map(([path, url]) => [keyOf(path), url]))

export const mapImage = (key: string): string | undefined => byKey.get(key)
