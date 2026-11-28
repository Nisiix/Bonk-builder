# Bonk builder

Strumento web non ufficiale, in italiano, che calcola le build ideali per il gioco PokéBonk. Non è affiliato a PokéBonk né a Nintendo / The Pokémon Company / Game Freak; il disclaimer completo è nel footer dell'app. Funziona offline, senza richieste di rete e senza sprite: tutto è in un unico file `dist/index.html`.

## Comandi

- `npm run extract`: estrae i dati di gioco in `data/game-data.json`.
- `npx vitest run`: test unitari e golden.
- `npm run build`: controllo dei tipi e build in un unico file `dist/index.html`. Senza `data/game-data.json` la build si ferma; con `BONK_FIXTURE=1 npm run build` usa i dati di test (l'app mostra il banner "Dati di test").
- `npm run test:e2e`: build con dati di test e smoke test Playwright su `dist/index.html` (375×812 e 1440×900).

## Dopo ogni patch del gioco

1. `npm run extract`. Se fallisce, il messaggio dice quale soglia o detector è saltato.
2. `npx vitest run`: i golden confrontano le formule con il gioco aggiornato.
3. `npm run build` e sostituisci il file pubblicato.

## Pubblicazione

Pubblicare lo strumento per altre persone richiede il consenso dello sviluppatore del gioco (contatto@pokebonk.com).
