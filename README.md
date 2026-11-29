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

## Classifica dopo una patch del gioco

La classifica (`data/rankings.json`) costa ore di calcolo; dopo una patch si aggiorna solo quel che è cambiato.
Accanto c'è `data/rankings-meta.json` (non entra nell'app): le impronte dei dati con cui è stata calcolata (un
hash per ogni Pokémon, mossa, fusione, strumento, Reliquia, passiva, vitamina, mappa e per ogni blocco globale,
compreso il codice del motore), le voci di riserva appena sotto le prime 25 e i tempi medi dei calcoli. Ogni voce
della classifica salva la sua build.

1. Sul PC: `npm run extract` (dati nuovi in `data/game-data.json`).
2. `npm run rankings:update -- <analysis-extra.json> 4 --dry-run`: dice cosa è cambiato e quante ricerche servono,
   senza calcolare. Poi lo stesso senza `--dry-run` (4 = processi).
   - Pokémon nuovo o cambiato: ricerca completa solo per lui, su ogni mappa, livello e modalità.
   - Mappa nuova o cambiata: due fasi più riempimento solo su quella mappa.
   - Strumento o Reliquia nuovi o cambiati, mossa cambiata: ogni build salvata si valuta con l'elemento al posto
     di uno compatibile (o in più); si rifà la ricerca solo dove il punteggio sale (riserva: entro 0,05 dal taglio).
   - Elemento cambiato o tolto: si rifanno le voci la cui build lo usa, poi il riempimento delle liste toccate.
   - Blocco globale cambiato (direttore, difficoltà, boss, senza fine, Prórroga, tipi, Laboratorio, archetipi,
     motore): serve il ricalcolo completo, `npm run rankings:full -- [analysis-extra.json] --detach`: a passi
     (livello per livello, a blocchi di mappe, poi unione e riempimento), riprendibile rilanciando lo stesso comando,
     registro in `.cache/rankings-run/run.log` (predefiniti `.cache/analysis-extra.json` e CPU − 1 processi). Il comando stima il
     tempo e si ferma. `--force-partial` procede comunque e segna la classifica come in parte non aggiornata.
3. `npx vitest run`, `npm run build` e pubblica.

Una classifica calcolata prima delle build salvate va completata una volta con
`npm run rankings:update -- <analysis-extra.json> 4 --backfill-builds` (una ricerca completa per voce).

## Pubblicazione

Pubblicare lo strumento per altre persone richiede il consenso dello sviluppatore del gioco (contatto@pokebonk.com).
