declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<object, object, unknown>
  export default component
}

declare module 'virtual:game-data' {
  /** Dati di gioco non ancora validati (data/game-data.json o la fixture di test). */
  export const rawData: unknown
  /** true se i dati sono la fixture di test: l'app mostra il banner "DATI DI TEST". */
  export const isFixtureData: boolean
}
