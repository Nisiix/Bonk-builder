# Officina Build per PokéBonk — Design e Piano di Implementazione

> **Per agenti che implementano:** SUB-SKILL RICHIESTA: usa superpowers:subagent-driven-development (consigliata) o superpowers:executing-plans per implementare questo piano task per task. Gli step usano la sintassi checkbox (`- [ ]`) per il tracciamento.

**Goal:** Uno strumento web non ufficiale, in italiano, che dato un Pokémon e una modalità (Sopravvivenza, Speedrun, Danno massimo) calcola il piano di build con il punteggio atteso più alto e, durante la partita, dice quale delle carte offerte conviene prendere.

**Architecture:** Uno script di estrazione scarica gli asset statici di PokéBonk, li importa in un browser headless su localhost e ricava per "forma" i dati di gioco (Pokémon, mosse, fusioni, strumenti, Reliquie, passive), più dei "golden" calcolati con le funzioni originali del gioco. Un motore TypeScript puro porta 1:1 le formule del gioco, valuta le build per obiettivo e le ottimizza con una beam search in un Web Worker. Una UI Vue 3 in stile PokéBonk viene impacchettata in un unico file HTML con i dati incorporati.

**Tech Stack:** Vue 3 + TypeScript (strict) + Vite, Vitest, Playwright (solo per estrazione e smoke test), zod, vite-plugin-singlefile, @fontsource/fredoka.

**Spec:** Parte 1 di questo stesso documento.

---

# PARTE 1 — Design

## Intento

Il giocatore vuole fare il punteggio più alto possibile. Il Piano build interno del gioco permette di **annotare** mosse, vitamine, fusioni e strumenti, e di copiare le build altrui, ma non dice **quale** combinazione rende di più né **perché**. L'Officina Build colma questo vuoto: calcola, confronta e spiega.

## Obiettivi

- Per ogni Pokémon giocabile e per ognuno dei tre obiettivi, produrre un **piano ideale**: le mosse (3 slot, 4 con il Laboratorio), le Unioni/fusioni, le priorità di strumenti, le vitamine e le Reliquie, in ordine di priorità.
- Un **Consigliere in partita**: il giocatore indica le 3 carte offerte e lo stato attuale della build, e lo strumento ordina le opzioni per guadagno di punteggio, spiegandone il motivo.
- Ogni raccomandazione mostra i **3 contributi principali** in parole semplici (es. "+18% danno da Lente Mirino").
- Dati aggiornabili a ogni patch con un solo comando, e versione dei dati visibile nella UI.
- Uso comodo da telefono (il giocatore lo tiene accanto al PC mentre gioca).

## Non-obiettivi

- Nessuna automazione del gioco, nessuna lettura dello schermo o della memoria del gioco, nessuna interazione con la partita.
- Nessuna chiamata a `api.pokebonk.com`: niente classifiche, profili o build di altri giocatori (alcuni le tengono private o non copiabili).
- Nessuna simulazione completa del combattimento (posizionamento, densità dell'orda, pathing).

## Anti-obiettivi (fallimento anche se "funziona")

- Sembrare il sito ufficiale: niente logo PokéBonk, niente nome PokéBonk come marchio del tool, niente sprite o artwork di Pokémon.
- Dare un punteggio silenziosamente sbagliato: un effetto che il motore non sa modellare va mostrato come **"non valutato"**, mai trattato come 0.
- Dati vecchi presentati come attuali dopo una patch.

## Vincoli

- Il gioco è in beta (v0.10.41 al 28/11/2026) e cambia spesso: l'estrazione non può dipendere dai nomi minificati delle esportazioni, che cambiano a ogni build.
- I testi del gioco sono scritti in spagnolo e tradotti a runtime tramite il bundle `it-*.js`.
- Uso personale. Prima di pubblicarlo per altri giocatori serve il consenso dello sviluppatore (Charcher, contatto@pokebonk.com).

## Cosa sappiamo del codice del gioco (ricognizione del 28/11/2026)

| Area | Dove | Forma osservata |
|---|---|---|
| Motore 3D | `three-*.js` | Three.js r186 |
| Formule statistiche | `stats-*.js` | `a(mon, level, extraAdds)` → blocco stat; `i(mon)` → `physical`/`special`/`null`; elenco di 42 chiavi stat (`maxHp`, `regen`, `armor`, `evasion`, `shieldMax`, `moveSpeed`, `damage`, `physical`, `special`, `attackSpeed`, `projectiles`, `area`, `duration`, `projSpeed`, `critChance`, `critDamage`, `lifesteal`, `thorns`, `knockback`, `pickupRange`, `xpGain`, `gold`, `luck`, `difficulty`, `eliteDamage`, `extraJumps`, `jumpHeight`, `statusChance`, `statusDamage`, `healing`, `superEffective`, `flinch`, `bounces`, `enemyAmount`, `megaCrit`, `overheal`, `powerup`, `eliteSpawn`, `slam` + `typeBoost`) |
| Fusioni | `registry-*.js` | array di `{key, kind: signature\|reaction\|type\|glitch, moves?, pair?, type, cls, cd, power, hits, range, status}`; ~138 di tipo signature |
| Regola di fusione | `machine-*.js` | prima la firma della coppia di mosse, poi la reazione tra tipi, poi la fusione di tipo uguale, altrimenti glitch; Unione = ×1.15 danno a entrambe + un bonus (`dmg`, `cd`, `count`, `area`, `dur`, `crit`, `status`) |
| Strumenti | `assets-*.js` | `{key, rarity 0–4, desc, mods:[{stat, add\|mul}], max}`; alcuni hanno `mods: []` ed effetti condizionali (es. `thick-club`, `rage-candy-bar`) |
| Reliquie | `assets-*.js` | costruite con `u(key, rarity, nome, mods, nomePassiva, descPassiva, params)`; 32 secondo le note di patch |
| Passive dei Pokémon | `buildplan-*.js` | mappa `key → {name, desc, mods, tick?}` (es. `photosynthesis`, `torrent-shell`) |
| Archetipi mosse | `moves-*.js`, `registry-*.js` | `arch` ∈ `strike`, `lob`, `wave`, `fusion`, `weather`, `buff`; campi `dmg, cd, count, area, speed, dur, pierce, status, statusChance, drain, critBonus, flinch, power` |
| Modalità in classifica | `services-*.js` | `classic`, `endless`, `time`, `kills`, `bossrush`, `tower`, `expedition`, `training` |
| Anti-cheat | `assets-*.js`, `main-*.js` | conta gli eventi sintetici e rileva webdriver: è un motivo in più per non toccare mai la partita |

Formula verificata dal bundle `stats` (servirà nei test):

```
norm(x)   = x / (hp+atk+def+spa+spd+spe) * 6
s         = 1 + level * 0.12
maxHp     = round((70 + 45*norm(hp)) * s)
regen     = 0.25 + 0.25*norm(hp)
armor     = 6*norm(def) + 3*norm(spd)
evasion   = 0.02 + 0.02*norm(spe)
moveSpeed = 0.92 + 0.12*norm(spe)
damage    = s
physical  = max(0.85, 1.02 + 0.3*(norm(atk) - 1))
special   = max(0.85, 1.02 + 0.3*(norm(spa) - 1))
classe    = null se |physical - special| < 0.05, altrimenti la maggiore
default   = critChance 0.05, critDamage 1.75, pickupRange 6, attackSpeed 1, area 1, duration 1 …
```

## Approcci considerati

1. **Calcolatore con i dati del gioco + ottimizzatore (SCELTO dall'utente).** Formule portate 1:1, punteggio per obiettivo, beam search. È veloce, spiegabile e si aggiorna rilanciando uno script. Approssima ciò che dipende dal movimento.
2. **Simulatore di partite Monte Carlo.** È più preciso, ma richiede di ricostruire buona parte del motore e si romperebbe a ogni patch.
3. **Statistiche dalle build dei top player.** Dipende dall'API e dalle build private altrui, e dice cosa fanno gli altri, non cosa è ottimale.

## Decisioni prese dall'utente

- Strumento fuori gioco, in stile PokéBonk, che aiuta a costruire la build del Pokémon scelto.
- Tre obiettivi: sopravvivenza, speedrun, danno massimo.
- Approccio 1.
- Consegna come markdown da implementare in un progetto Claude.

## Decisioni prese da Claude (correggibili)

- **Nome:** "Officina Build", con sottotitolo "strumento non ufficiale per PokéBonk".
- **Mappa obiettivo → classifica:** Sopravvivenza = `endless`, Speedrun = `time`, Danno massimo = `kills`/`bossrush`. Configurabile in `src/engine/objectives.ts`.
- **Doppia uscita:** piano ideale e Consigliere in partita.
- **Niente immagini di Pokémon:** nomi in testo, chip colorate per tipo.
- **Stile:** sfondo a gradiente tramonto (arancio→magenta→viola), pannelli blu notte con bordo oro, bottoni "pillola" grandi e saturi (rosso, verde, viola, giallo), font Fredoka in grassetto bianco, ombre dure sotto i bottoni.
- **Distribuzione:** un unico file HTML (dati inclusi), apribile da telefono o pubblicabile come artifact privato.
- **Golden test:** lo script di estrazione esegue le **funzioni originali** del gioco su campioni e salva gli output, così il port TypeScript viene verificato contro il gioco vero.

## Lasciato a chi implementa

- La formula esatta di riduzione danni dell'armatura e la scala dei nemici per zona. Vanno cercate nel bundle `main-*.js` durante il Task 2. Finché non si trovano, si usa l'assunzione configurabile `armor / (armor + 100)`, marcata "stimata" nella UI.
- Ampiezza della beam search e pesi degli obiettivi, entro i limiti del Task 7.

---

# PARTE 2 — Piano di implementazione

## Vincoli globali

- Node ≥ 20, Vue 3.5+, TypeScript `strict: true`, Vite 6+, Vitest 2+.
- UI interamente in italiano. Se manca una traduzione, mostrare il testo spagnolo seguito da `·ES`.
- Nessuna immagine o sprite di Pokémon, nessun logo PokéBonk. Footer fisso: "Strumento non ufficiale, non affiliato a PokéBonk né a Nintendo / The Pokémon Company / Game Freak. Dati di gioco © Charcher. Pokémon © Nintendo."
- Nessuna richiesta di rete a runtime: tutti i dati sono incorporati nell'HTML.
- L'estrazione scarica solo file statici da `https://pokebonk.com/` e `https://pokebonk.com/assets/`, al massimo una volta per versione (cache in `.cache/<versione>/`), con user-agent dichiarato `OfficinaBuild-extractor/1.0`. Mai `api.pokebonk.com`.
- Il motore (`src/engine/**`) è puro: niente DOM, niente Vue, deterministico (nessun `Math.random`).
- Ottimizzazione completa in meno di 2 s su un telefono di fascia media, dentro un Web Worker.

## Review Focus

1. **Patch del gioco.** Dopo un aggiornamento i dati estratti possono essere incompleti. L'estrazione deve fallire con un errore chiaro se i conteggi escono dalle soglie. La UI mostra "Dati del gioco vX del GG/MM" e un avviso se sono più vecchi di 14 giorni. → test nel Task 2 e nel Task 10.
2. **Effetti non modellabili** (strumenti con `mods: []`, passive con `tick`, Reliquie con `params`). Vanno marcati "non valutato" con il motivo, mai contati come 0. → test nel Task 4.
3. **Pokémon con classe `null`** (fisico e speciale equilibrati). Le mosse vanno valutate con il moltiplicatore della loro classe, senza forzarne una. → test nel Task 5.
4. **Consigliere con carte non prendibili** (strumento già al `max` di copie, mossa già posseduta, slot pieni). L'opzione va mostrata come "non disponibile" con il motivo, non classificata. → test nel Task 8.
5. **Traduzioni mancanti o nomi duplicati** tra spagnolo e italiano. La ricerca deve funzionare su entrambi, senza crash. → test nel Task 3.

## Struttura dei file

```
officina-build/
├─ scripts/extract/
│  ├─ download.ts        # scarica index + bundle in .cache/<ver>/
│  ├─ serve-and-load.ts  # serve la cache su localhost, apre Playwright, importa i moduli
│  ├─ detectors.ts       # riconoscimento per forma delle esportazioni
│  ├─ golden.ts          # esegue le funzioni originali del gioco su campioni
│  └─ extract.ts         # orchestratore → data/game-data.json + tests/golden/*.json
├─ data/
│  ├─ game-data.json     # generato
│  └─ special-effects.ts # effetti condizionali scritti a mano
├─ src/engine/
│  ├─ types.ts  stats.ts  i18n.ts  effects.ts  combat.ts
│  ├─ objectives.ts  optimizer.ts  optimizer.worker.ts  advisor.ts
├─ src/ui/
│  ├─ theme.css
│  ├─ components/ PillButton.vue Panel.vue TypeChip.vue ScoreBars.vue Contribution.vue
│  └─ screens/ PickMon.vue PickMode.vue PlanResult.vue Advisor.vue About.vue
├─ src/App.vue  src/main.ts  src/store.ts
├─ tests/ engine/*.test.ts  extract/*.test.ts  golden/*.json  e2e/smoke.spec.ts
└─ vite.config.ts  package.json  tsconfig.json
```

---

### Task 1: Scaffold, tipi di dominio e formule statistiche

**Files:**
- Create: `package.json`, `vite.config.ts`, `tsconfig.json`, `src/engine/types.ts`, `src/engine/stats.ts`
- Test: `tests/engine/stats.test.ts`

**Interfaces:**
- Produces (`types.ts`):

```ts
export type PkType = 'normal'|'fire'|'water'|'grass'|'electric'|'ice'|'fighting'|'poison'|'ground'|'flying'|'psychic'|'bug'|'rock'|'ghost'|'dragon'|'dark'|'steel'|'fairy';
export type StatKey = 'maxHp'|'regen'|'armor'|'evasion'|'shieldMax'|'moveSpeed'|'damage'|'physical'|'special'|'attackSpeed'|'projectiles'|'area'|'duration'|'projSpeed'|'critChance'|'critDamage'|'lifesteal'|'thorns'|'knockback'|'pickupRange'|'xpGain'|'gold'|'luck'|'difficulty'|'eliteDamage'|'extraJumps'|'jumpHeight'|'statusChance'|'statusDamage'|'healing'|'superEffective'|'flinch'|'bounces'|'enemyAmount'|'megaCrit'|'overheal'|'powerup'|'eliteSpawn'|'slam';
export interface Mod { stat: StatKey; add?: number; mul?: number }
export interface BaseStats { hp: number; atk: number; def: number; spa: number; spd: number; spe: number }
export interface Mon { key: string; name: string; types: [PkType] | [PkType, PkType]; base: BaseStats; passive?: string; learnable: string[] }
export type MoveClass = 'physical'|'special';
export interface MoveDef { key: string; name: string; type: PkType; type2?: PkType; cls: MoveClass; arch: 'strike'|'lob'|'wave'|'fusion'|'weather'|'buff'; dmg: number; cd: number; count: number; area: number; speed: number; dur: number; pierce: number; status: string|null; statusChance: number; drain: number; critBonus: number; flinch: number; power: number }
export interface FusionDef { key: string; kind: 'signature'|'reaction'|'type'|'glitch'; moves?: [string, string]; pair?: [PkType[], PkType[]]; type: PkType; type2?: PkType; cls: MoveClass; cd: number; power: number; hits: number; member?: number; name: string; desc: string }
export interface ItemDef { key: string; name: string; desc: string; rarity: 0|1|2|3|4; mods: Mod[]; max: number }
export interface RelicDef { key: string; name: string; rarity: number; mods: Mod[]; passiveName: string; passiveDesc: string; params: Record<string, number> }
export interface PassiveDef { key: string; name: string; desc: string; mods: Mod[]; hasTick: boolean }
export interface GameData { version: string; extractedAt: string; mons: Mon[]; moves: MoveDef[]; fusions: FusionDef[]; items: ItemDef[]; relics: RelicDef[]; passives: PassiveDef[]; typeChart: Record<PkType, Partial<Record<PkType, number>>> }
export type StatBlock = Record<StatKey, number> & { typeBoost: Partial<Record<PkType, number>> };
export interface Build { monKey: string; level: number; moves: string[]; unions: [string, string][]; items: Record<string, number>; relics: string[]; vitamins: Partial<Record<StatKey, number>> }
export type Objective = 'survival'|'speed'|'damage';
```

- Produces (`stats.ts`): `computeBaseStats(mon: Mon, level: number, extra?: Partial<Record<StatKey, number>>): StatBlock`, `classBias(mon: Mon): MoveClass | null`

- [ ] **Step 1: Scaffold** con `npm create vite@latest officina-build -- --template vue-ts`, poi aggiungi `vitest`, `zod`, `vite-plugin-singlefile`, `@fontsource/fredoka`, `playwright`. Script: `test`, `build`, `extract`.
- [ ] **Step 2: Scrivi i test che falliscono** in `tests/engine/stats.test.ts`

```ts
const flat: Mon = { key:'t', name:'T', types:['normal'], base:{hp:50,atk:50,def:50,spa:50,spd:50,spe:50}, learnable:[] };
test('livello 0, statistiche uguali', () => {
  const s = computeBaseStats(flat, 0);
  expect(s.maxHp).toBe(115); expect(s.regen).toBeCloseTo(0.5); expect(s.armor).toBeCloseTo(9);
  expect(s.evasion).toBeCloseTo(0.04); expect(s.moveSpeed).toBeCloseTo(1.04);
  expect(s.physical).toBeCloseTo(1.02); expect(s.special).toBeCloseTo(1.02); expect(s.damage).toBe(1);
  expect(s.critChance).toBe(0.05); expect(s.critDamage).toBe(1.75); expect(s.pickupRange).toBe(6);
});
test('livello 10 scala PS e danno', () => {
  const s = computeBaseStats(flat, 10);
  expect(s.maxHp).toBe(253); expect(s.damage).toBeCloseTo(2.2);
});
test('extra si somma', () => { expect(computeBaseStats(flat, 0, { armor: 5 }).armor).toBeCloseTo(14); });
test('classBias', () => {
  expect(classBias(flat)).toBeNull();
  expect(classBias({ ...flat, base: { ...flat.base, atk: 100 } })).toBe('physical');
  expect(classBias({ ...flat, base: { ...flat.base, spa: 100 } })).toBe('special');
});
```

- [ ] **Step 3: Verifica che falliscano:** `npx vitest run tests/engine/stats.test.ts`. Atteso: FAIL (modulo mancante).
- [ ] **Step 4: Implementa** `computeBaseStats` e `classBias` seguendo la formula della Parte 1. Tutte le altre chiavi stat partono dai default del bundle (1 per i moltiplicatori, 0 per gli additivi).
- [ ] **Step 5: Verifica:** stesso comando. Atteso: PASS.
- [ ] **Step 6: Commit** `feat: scaffold, tipi di dominio e formule statistiche`

---

### Task 2: Estrazione dati e golden test

**Files:**
- Create: `scripts/extract/download.ts`, `serve-and-load.ts`, `detectors.ts`, `golden.ts`, `extract.ts`, `src/engine/schema.ts`
- Test: `tests/extract/detectors.test.ts`, `tests/extract/fixtures/*.js`

**Interfaces:**
- Consumes: tipi del Task 1.
- Produces:
  - `downloadAssets(): Promise<{ version: string; dir: string }>`. La versione viene letta dall'HTML (`v0.10.41`) o dall'hash dei bundle.
  - `loadModules(dir: string): Promise<Record<string, Record<string, unknown>>>`: nome file → esportazioni.
  - Detector: `isMoveDef(x)`, `isFusionDef(x)`, `isItemDef(x)`, `isRelicDef(x)`, `isMon(x)`, `isPassiveMap(x)`, `isStatsFn(fn)`, `isClassFn(fn)`, `isFusionResolver(fn)`. Sono predicati `(x: unknown) => boolean`.
  - `gameDataSchema` (zod), che ricalca `GameData`.
  - Output: `data/game-data.json`, `tests/golden/stats.json` (≥ 30 casi `{mon, level, out}`), `tests/golden/fusion.json` (≥ 40 casi `{a, b, fusionKey}`).

- [ ] **Step 1: Scrivi i test dei detector** su fixture copiate da frammenti reali (gli esempi della tabella "Ricognizione"):

```ts
test('riconosce uno strumento', () => expect(isItemDef({key:'oran-berry',rarity:0,desc:'x',mods:[{stat:'maxHp',add:15}]})).toBe(true));
test('riconosce una fusione firma', () => expect(isFusionDef({key:'fu-1',kind:'signature',moves:['razor-leaf','solar-beam'],type:'grass',cls:'special',cd:3.4,power:1,hits:4.6})).toBe(true));
test('scarta oggetti simili', () => expect(isItemDef({key:'x',rarity:0})).toBe(false));
test('isStatsFn riconosce la funzione delle statistiche', () => {
  const fake = (m:any,l:number)=>({maxHp:1,regen:1,armor:1,moveSpeed:1});
  expect(isStatsFn(fake)).toBe(true); expect(isStatsFn(()=>1)).toBe(false);
});
```

- [ ] **Step 2: Verifica che falliscano:** `npx vitest run tests/extract`.
- [ ] **Step 3: Implementa i detector.** Ogni predicato controlla le chiavi obbligatorie e i loro tipi. Le funzioni vengono provate dentro un `try` con un Pokémon finto.
- [ ] **Step 4: Implementa `downloadAssets`.** Scarica `index.html`, ricava gli URL `assets/*.js` e `modulepreload`, poi segue ricorsivamente gli `import` relativi (inclusi `atlas.json`). Salva in `.cache/<versione>/assets/`; se la cartella esiste già, non scarica nulla.
- [ ] **Step 5: Implementa `loadModules`.** Serve `.cache/<ver>` con un server statico su `127.0.0.1`, poi con Playwright Chromium headless apre una pagina vuota di quell'origine. Prima imposta in `localStorage` la lingua `it` (cerca la chiave nel bundle `i18n-*.js`), poi esegue `await import('/assets/<file>')` solo per `stats`, `registry`, `machine`, `assets`, `buildplan`, `moves`, `i18n`, `it`. Non importa mai `main-*.js` (avvierebbe il gioco).
- [ ] **Step 6: Implementa `extract.ts`.** Percorre in profondità le esportazioni (array, oggetti, Map) e applica i detector. Normalizza nei tipi del Task 1 e valida con `gameDataSchema`. Poi fa i controlli di soglia, che falliscono con un messaggio che dice cosa manca: `mons ≥ 151`, `moves ≥ 100`, `fusions ≥ 100`, `items ≥ 40`, `relics ≥ 30`, `passives ≥ 10`. Infine cerca nel bundle `main-*.js` (solo come testo) la funzione di riduzione danni dell'armatura e la salva in `docs/reference/armor.txt` per il Task 5.
- [ ] **Step 7: Implementa `golden.ts`.** Esegue nel browser la funzione statistiche originale su 30 Pokémon reali × livelli `[0, 10, 25, 40]` e il risolutore di fusioni originale su 40 coppie di mosse, poi scrive i file in `tests/golden/`.
- [ ] **Step 8: Esegui** `npm run extract`. Atteso: `data/game-data.json` valido, con il riepilogo dei conteggi stampato e nessuna soglia violata.
- [ ] **Step 9: Aggiungi il golden test** in `tests/engine/stats.test.ts`: per ogni caso di `tests/golden/stats.json`, ogni chiave numerica di `computeBaseStats` deve stare entro `1e-6`. Esegui `npx vitest run`. Atteso: PASS.
- [ ] **Step 10: Commit** `feat: estrazione dati di gioco e golden test`

---

### Task 3: Traduzioni e ricerca

**Files:**
- Create: `src/engine/i18n.ts`
- Test: `tests/engine/i18n.test.ts`

**Interfaces:**
- Produces: `translate(es: string, dict: Record<string,string>): { text: string; missing: boolean }`, `searchIndex(data: GameData): (q: string) => { kind: 'mon'|'move'|'item'|'relic'; key: string; label: string }[]`

- [ ] **Step 1: Test.**

```ts
test('traduce', () => expect(translate('Fotosíntesis', {'Fotosíntesis':'Fotosintesi'})).toEqual({text:'Fotosintesi', missing:false}));
test('fallback ES', () => expect(translate('Hoja', {})).toEqual({text:'Hoja ·ES', missing:true}));
test('ricerca su IT ed ES, senza accenti', () => { /* fixture con 'Fotosintesi'/'Fotosíntesis' */ expect(search('fotosintesis')[0].key).toBe('photosynthesis'); });
test('query vuota restituisce []', () => expect(search('')).toEqual([]));
```

- [ ] **Step 2–4:** Verifica che falliscano, implementa (normalizzazione NFD senza diacritici, minuscolo) e verifica che passino. Se l'estrazione ha già restituito i nomi in italiano, `translate` li lascia invariati.
- [ ] **Step 5: Commit** `feat: traduzioni e ricerca`

---

### Task 4: Modificatori ed effetti speciali

**Files:**
- Create: `src/engine/effects.ts`, `data/special-effects.ts`
- Test: `tests/engine/effects.test.ts`

**Interfaces:**
- Produces:
  - `applyMods(stats: StatBlock, mods: Mod[]): StatBlock`. Prima tutti gli `add`, poi tutti i `mul` in moltiplicazione, salvo che il golden del Task 2 dimostri un ordine diverso.
  - `SpecialEffect = { key: string; evaluate?: (ctx: EffectCtx) => Partial<Record<StatKey, number>>; reason?: string }`
  - `collectEffects(build: Build, data: GameData): { mods: Mod[]; unmodeled: { source: string; reason: string }[] }`

- [ ] **Step 1: Test.**

```ts
test('mul impilati', () => expect(applyMods(base, [{stat:'damage',mul:1.25},{stat:'damage',mul:1.2}]).damage).toBeCloseTo(1.5));
test('add prima di mul', () => expect(applyMods(base0Armor, [{stat:'armor',mul:2},{stat:'armor',add:5}]).armor).toBeCloseTo(10));
test('copie di strumento moltiplicano i mods', () => { /* items: {'quick-powder': 2} → moveSpeed ×1.07² */ });
test('effetto senza mods e senza special-effect → unmodeled', () => {
  const r = collectEffects(buildWith({items:{'rage-candy-bar':1}}), data);
  expect(r.unmodeled).toContainEqual({ source:'rage-candy-bar', reason: expect.any(String) });
});
test('thick-club modellato: ×1.01 ogni 2 armatura, max ×1.5 per copia', () => { /* armor 40 → physical ×1.2 */ });
```

- [ ] **Step 2–4:** Verifica che falliscano, implementa e verifica che passino. In `data/special-effects.ts` modella almeno `thick-club` e `rage-candy-bar` (ipotizzando PS al 40% solo per l'obiettivo `damage`), più le passive con `tick` note (`torrent-shell`: scudo pari all'8% PS ogni 8 s → `shieldMax`). Ogni effetto non modellato finisce in `unmodeled`.
- [ ] **Step 5: Commit** `feat: modificatori ed effetti speciali`

---

### Task 5: Modello di combattimento

**Files:**
- Create: `src/engine/combat.ts`
- Test: `tests/engine/combat.test.ts`

**Interfaces:**
- Consumes: `applyMods`, `computeBaseStats`, golden `fusion.json`.
- Produces:
  - `resolveFusion(a: MoveDef, b: MoveDef, fusions: FusionDef[]): FusionDef`: prima la firma della coppia (in qualsiasi ordine), poi la reazione tra tipi, poi il tipo uguale, altrimenti glitch.
  - `moveDps(m: MoveDef, s: StatBlock, ctx: { targetTypes?: PkType[]; typeChart: GameData['typeChart'] }): number`
  - `effectiveHp(s: StatBlock, armorFn: (armor: number) => number): number`
  - `armorReduction(armor: number): number`. Usa la formula trovata in `docs/reference/armor.txt`, altrimenti `armor/(armor+100)` con la costante esportata `ARMOR_IS_ESTIMATED = true`.

- [ ] **Step 1: Test.**

```ts
test('golden fusioni', () => { for (const c of goldenFusion) expect(resolveFusion(mv(c.a), mv(c.b), data.fusions).key).toBe(c.fusionKey); });
test('firma in ordine inverso', () => expect(resolveFusion(mv('solar-beam'), mv('razor-leaf'), data.fusions).key).toBe('fu-1'));
test('classe null: usa il moltiplicatore della classe della mossa', () => {
  const s = { ...stats, physical: 1.3, special: 0.9 };
  expect(moveDps(physMove, s, ctx) / moveDps(specMoveSame, s, ctx)).toBeCloseTo(1.3/0.9);
});
test('crit atteso', () => { /* critChance 0.5, critDamage 2 → ×1.5 rispetto a critChance 0 */ });
test('EHP cresce con evasione', () => expect(effectiveHp({...s, evasion:.2}, armorReduction)).toBeGreaterThan(effectiveHp(s, armorReduction)));
```

- [ ] **Step 2–4:** Verifica che falliscano, implementa e verifica che passino. Formula del DPS: `dmg × power/100 × damage × cls × (1 + critChance·(critDamage−1)) × max(1, count + projectiles) × attackSpeed / cd`. A questo si aggiunge `× typeBoost[type]`, e `× superEffective × chart` se ci sono `targetTypes`. Le fusioni appena create ×2 rispetto ai due attacchi; l'Unione ×1.15 su entrambe.
- [ ] **Step 5: Commit** `feat: modello di combattimento`

---

### Task 6: Obiettivi e punteggio

**Files:**
- Create: `src/engine/objectives.ts`
- Test: `tests/engine/objectives.test.ts`

**Interfaces:**
- Produces:
  - `ScoreBreakdown = { total: number; axes: { dps: number; ehp: number; clear: number }; contributions: { source: string; label: string; delta: number }[]; unmodeled: { source: string; reason: string }[]; estimated: boolean }`
  - `evaluate(build: Build, data: GameData, objective: Objective): ScoreBreakdown`
  - `OBJECTIVE_WEIGHTS: Record<Objective, { dps: number; ehp: number; clear: number }>` = `survival {dps:.25, ehp:.6, clear:.15}`, `speed {dps:.3, ehp:.15, clear:.55}`, `damage {dps:.8, ehp:.15, clear:.05}`
  - `LEADERBOARD_MODE: Record<Objective, string[]>` = `survival ['endless']`, `speed ['time']`, `damage ['kills','bossrush']`
- Assi: `dps` = somma del DPS delle mosse e delle fusioni; `ehp` = `effectiveHp` + `regen·60` + `lifesteal·dps·60` (finestra di 60 s); `clear` = `dps × area × moveSpeed × (pickupRange/6)^0.5`. `total` = Σ peso·ln(asse). I contributi si calcolano come differenza togliendo una fonte alla volta.

- [ ] **Step 1: Test.**

```ts
test('stessa build: survival premia l\'armatura più di damage', () => { /* +20 armatura: Δsurvival > Δdamage */ });
test('contributi ordinati e con etichetta italiana', () => { const r = evaluate(b, data, 'damage'); expect(r.contributions[0].delta).toBeGreaterThanOrEqual(r.contributions[1].delta); });
test('estimated true se armatura stimata', () => expect(evaluate(b, data, 'survival').estimated).toBe(ARMOR_IS_ESTIMATED));
test('deterministico', () => expect(evaluate(b, data, 'speed')).toEqual(evaluate(b, data, 'speed')));
```

- [ ] **Step 2–4:** Verifica che falliscano, implementa e verifica che passino.
- [ ] **Step 5: Commit** `feat: obiettivi e punteggio`

---

### Task 7: Ottimizzatore

**Files:**
- Create: `src/engine/optimizer.ts`, `src/engine/optimizer.worker.ts`
- Test: `tests/engine/optimizer.test.ts`

**Interfaces:**
- Produces:
  - `OptimizeRequest = { monKey: string; objective: Objective; level: number; fourthSlot: boolean; ownedItems?: string[]; beamWidth?: number }`
  - `PlanStep = { order: number; kind: 'move'|'union'|'item'|'relic'|'vitamin'; key: string; why: string }`
  - `optimize(data: GameData, req: OptimizeRequest): { build: Build; steps: PlanStep[]; score: ScoreBreakdown; alternatives: { build: Build; score: ScoreBreakdown }[] }`
  - Worker: messaggio `{ type: 'optimize', req }` → `{ type: 'result', result }`
- Algoritmo: beam search a fasi (mosse dalle `learnable` → coppie di Unione → strumenti per rarità decrescente fino a 6 slot → Reliquie fino a 3 → vitamine). `beamWidth` è 200 di default, e a ogni fase tiene i migliori secondo `evaluate`. `steps` viene ordinato per guadagno marginale decrescente. `alternatives` contiene le 2 migliori build con mosse diverse.

- [ ] **Step 1: Test.**

```ts
test('rispetta gli slot', () => { const r = optimize(data, {monKey:'bulbasaur', objective:'damage', level:40, fourthSlot:false}); expect(r.build.moves.length).toBe(3); });
test('4° slot con Laboratorio', () => expect(optimize(data, {...req, fourthSlot:true}).build.moves.length).toBe(4));
test('solo mosse apprendibili', () => { const m = data.mons.find(x=>x.key==='bulbasaur')!; for (const k of r.build.moves) expect(m.learnable).toContain(k); });
test('rispetta max copie', () => { for (const [k,n] of Object.entries(r.build.items)) expect(n).toBeLessThanOrEqual(item(k).max); });
test('batte una build casuale fissa', () => expect(r.score.total).toBeGreaterThan(evaluate(fixedBuild, data, 'damage').total));
test('obiettivi diversi danno build diverse', () => expect(optimize(data,{...req,objective:'survival'}).build).not.toEqual(optimize(data,{...req,objective:'damage'}).build));
test('prestazioni', () => { const t=performance.now(); optimize(data, req); expect(performance.now()-t).toBeLessThan(1500); });
```

- [ ] **Step 2–4:** Verifica che falliscano, implementa e verifica che passino.
- [ ] **Step 5: Commit** `feat: ottimizzatore beam search`

---

### Task 8: Consigliere in partita

**Files:**
- Create: `src/engine/advisor.ts`
- Test: `tests/engine/advisor.test.ts`

**Interfaces:**
- Produces:
  - `Offer = { kind: 'move'|'item'|'relic'|'vitamin'|'union'; key: string }`
  - `AdviceResult = { offer: Offer; available: boolean; reason?: string; gain: number; why: string }`
  - `adviseOffer(data: GameData, current: Build, offers: Offer[], objective: Objective, fourthSlot: boolean): AdviceResult[]`. Ordina per `gain` decrescente; le opzioni non disponibili vanno in fondo.

- [ ] **Step 1: Test.**

```ts
test('strumento al max → non disponibile', () => { const r = adviseOffer(data, {...b, items:{'thick-club':2}}, [{kind:'item',key:'thick-club'}], 'damage', false); expect(r[0]).toMatchObject({available:false, reason:expect.stringContaining('massimo')}); });
test('mossa già posseduta → non disponibile', () => { /* ... */ });
test('slot mosse pieni → non disponibile', () => { /* 3 mosse, fourthSlot false */ });
test('ordinamento per guadagno', () => { const r = adviseOffer(data, b, three, 'damage', false); expect(r[0].gain).toBeGreaterThanOrEqual(r[1].gain); });
test('why in italiano non vuoto', () => expect(r[0].why.length).toBeGreaterThan(0));
```

- [ ] **Step 2–4:** Verifica che falliscano, implementa e verifica che passino.
- [ ] **Step 5: Commit** `feat: consigliere in partita`

---

### Task 9: Tema e componenti in stile PokéBonk

**Files:**
- Create: `src/ui/theme.css`, `src/ui/components/{PillButton,Panel,TypeChip,ScoreBars,Contribution}.vue`
- Test: `tests/ui/components.test.ts` (Vue Test Utils + happy-dom)

**Interfaces:**
- Produces:
  - Token CSS: `--sunset: linear-gradient(160deg,#ff8a3a 0%,#e0457b 45%,#5b2a86 100%)`, `--panel:#1b2140`, `--gold:#f5b82e`, `--red:#ff5a5f`, `--green:#3ecf8e`, `--purple:#7a5cff`, `--yellow:#ffd23f`, `--ink:#ffffff`, `--radius-pill:999px`, `--shadow-hard:0 4px 0 rgba(0,0,0,.35)`, font `Fredoka` 600/700
  - `PillButton` props `{ color: 'red'|'green'|'purple'|'yellow'; icon?: string; sub?: string }`
  - `TypeChip` props `{ type: PkType }`, con un colore per ognuno dei 18 tipi
  - `ScoreBars` props `{ axes: ScoreBreakdown['axes']; objective: Objective }`
  - `Contribution` props `{ label: string; delta: number }`, verde se positivo e rosso se negativo

- [ ] **Step 1: Test:** `PillButton` emette `click`; `TypeChip` mostra il nome del tipo in italiano; `ScoreBars` evidenzia l'asse con peso maggiore per l'obiettivo.
- [ ] **Step 2–4:** Verifica che falliscano, implementa e verifica che passino. Bottoni alti almeno 48 px (bersagli touch), contrasto testo/fondo ≥ 4.5:1.
- [ ] **Step 5: Commit** `feat: tema e componenti`

---

### Task 10: Schermate e flusso

**Files:**
- Create: `src/ui/screens/{PickMon,PickMode,PlanResult,Advisor,About}.vue`, `src/store.ts`, `src/App.vue`
- Test: `tests/ui/flow.test.ts`

**Interfaces:**
- Consumes: `searchIndex`, worker dell'ottimizzatore, `adviseOffer`, componenti del Task 9.
- Produces: `store` reattivo `{ monKey, objective, level, fourthSlot, currentBuild, lastResult }`, salvato in `localStorage` con la chiave `officina-build:v1` (letture e scritture dentro `try/catch`).

Schermate:

```
[PickMon]  Cerca: [______]   chip tipo filtro
           Bulbasaur  [Erba][Veleno]   ›
[PickMode] ( Sopravvivenza ) ( Speedrun ) ( Danno massimo )
           Livello [40]   [x] 4° slot (Laboratorio)
[PlanResult] Punteggio ■■■■□  DPS / Resistenza / Pulizia
           1. Mossa: Foglielama — +22% DPS
           2. Unione: Foglielama + Solarraggio → Rayo Floral
           …  ⚠ "Non valutato: Barretta Rabbia (effetto condizionale)"
[Advisor]  Build attuale (tocca per modificare)
           Carte offerte: [+] [+] [+]  →  ★ Prendi: Lente Mirino (+9%)
[About]    Dati del gioco v0.10.41 del 28/11 · avviso se > 14 giorni · crediti
```

- [ ] **Step 1: Test:** scelta Pokémon → modalità → risultato con almeno 3 passi; dall'Advisor, con 3 offerte, la prima è marcata ★; con `extractedAt` più vecchio di 14 giorni compare il banner "Dati forse superati: rilancia `npm run extract`"; con `estimated: true` compare la nota "Resistenza stimata".
- [ ] **Step 2–4:** Verifica che falliscano, implementa e verifica che passino. Durante il calcolo il bottone mostra "Calcolo…" e la UI resta reattiva.
- [ ] **Step 5: Commit** `feat: schermate e flusso`

---

### Task 11: Build a file unico e verifica finale

**Files:**
- Modify: `vite.config.ts` (aggiunge `viteSingleFile()` e worker inline)
- Test: `tests/e2e/smoke.spec.ts` (Playwright sul file `dist/index.html`)

- [ ] **Step 1: Test e2e:** apre `dist/index.html` a 375×812 e a 1440×900, sceglie un Pokémon e "Danno massimo" e attende un risultato entro 3 s. Verifica il footer con il disclaimer, l'assenza di richieste di rete esterne (`page.on('request')` registra solo `file://` o `data:`) e l'assenza di elementi `<img>` con sprite.
- [ ] **Step 2–4:** Verifica che fallisca, configura la build singlefile e verifica che passi.
- [ ] **Step 5: Verifica manuale** con il gioco: per 2 Pokémon e 3 obiettivi, confronta il piano con una partita reale e annota in `docs/verifica.md` dove la stima si discosta.
- [ ] **Step 6: Commit** `feat: build a file unico e smoke test`

---

## Dopo ogni patch del gioco

1. `npm run extract`. Se fallisce, il messaggio dice quale soglia o detector è saltato.
2. `npx vitest run`: i golden confrontano le formule con il gioco aggiornato.
3. `npm run build` e sostituisci il file pubblicato.
