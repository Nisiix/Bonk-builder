/**
 * Guida alle attività in mappa (altari, sfide, Mega Ball, negozi, catture, eventi), per modalità.
 * Ricavata dai file statici del gioco (build mx0co102, v0.10.42): testi della guida in italiano e valori
 * letti nel codice di generazione della mappa. Qui ci sono solo descrizioni con parole nostre e numeri,
 * mai codice del gioco. I consigli per modalità distinguono ciò che il gioco dice ('gioco') da ciò che
 * ne deduciamo ('consiglio'). Da ricontrollare a ogni nuova versione del gioco.
 */
import type { Objective } from '../src/engine/types'

export type ActivityKind = 'altar' | 'event' | 'collectible' | 'capture' | 'shop' | 'boss' | 'zone' | 'other'
export interface Activity {
  key: string; name: string; kind: ActivityKind
  /** Come si trova o si avvia */
  trigger: string
  reward: string
  cost: string
  /** Solo in queste mappe (assente = tutte le mappe classiche) */
  maps?: string[]
  /** Solo nella partita classica o solo in Sopravvivenza */
  only?: 'classic' | 'survival'
}
export interface MapNotes {
  sanctuary: string
  legendaryHow: string
  /** Possibili guardiani, Dominanti ed Evocatori per zona (1, 2, 3) */
  guardians: string[][]; totems: string[][]; summoners: string[][]
  /** Pool del clima (i doppioni pesano di più) */
  weather: string[]
  /** Attività proprie della mappa */
  events: string[]
}
export type Verdict = 'fai' | 'valuta' | 'evita'
export interface Advice {
  activity: string; verdict: Verdict; why: string
  /** 'gioco' = conseguenza diretta di ciò che il gioco dice; 'consiglio' = nostra deduzione */
  basis: 'gioco' | 'consiglio'
  /** Solo se la build ha Unioni */
  needsUnions?: boolean
}

export const GUIDE_VERSION = 'v0.10.42'

/** Clima: tipi con danni ×1,3 (boost) e ×0,75 (nerf). */
export const WEATHER: Record<string, { name: string; boost: string[]; nerf: string[] }> = {
  clear: { name: 'Sereno', boost: [], nerf: [] },
  rain: { name: 'Pioggia', boost: ['water', 'electric'], nerf: ['fire'] },
  sun: { name: 'Sole', boost: ['fire', 'grass'], nerf: ['water'] },
  sand: { name: 'Tempesta di sabbia', boost: ['rock', 'ground', 'steel'], nerf: [] },
  hail: { name: 'Grandine', boost: ['ice'], nerf: [] },
  fog: { name: 'Nebbia', boost: ['ghost', 'dark'], nerf: [] },
  ash: { name: 'Cenere', boost: ['fire', 'dragon'], nerf: ['ice'] },
}

export const ACTIVITIES: Activity[] = [
 {
  "key": "altare-unown",
  "name": "Altare Unown",
  "kind": "altar",
  "trigger": "Resta dentro il cerchio finché la carica si riempie (se esci, si svuota dopo 1,2 s). Generato all'inizio di ogni zona (classica) su tutte le mappe classiche; quantità per zona: ~5 (scala con l'area mappa: round(5×(0,5+0,5×areaMul))); Sopravvivenza ~3 e si rigenerano dopo 200 s.",
  "reward": "Scegli una benedizione. 4 livelli: comune (offre 3, ne prendi 1), raro (3/1), epico (3/1), dorato (4 offerte, ne prendi 2). Rarità minima offerta: 0/1/2/3 per livello (campo min). Distribuzione per zona: ~15% epici (se ≥4 altari), ~30% rari, resto comuni; il primo può diventare dorato con prob. min(30%, 20%×√fortuna).",
  "cost": "Tempo fermo: carica base 8/14/22/35 s (comune/raro/epico/dorato) × (1+0,25×(zona−1)), ridotto da Chiave segreta (÷(1+0,3×n)). Epico e dorato evocano 4 e 6 ondate durante la carica ('I Unown chiamano l'orda'). Il dorato è sigillato nei primi 90 s della zona. In co-op caricano più giocatori insieme."
 },
 {
  "key": "altare-potere",
  "name": "Altare del Potere",
  "kind": "altar",
  "trigger": "Resta dentro il cerchio. 1 per zona (scalato con l'area), 1 in Sopravvivenza (si rigenera dopo 240 s). Serve aver sbloccato la Forma Massima del Pokémon (Amicizia Lv. 5).",
  "reward": "1 carica di Forma Massima (max 3). Con F: 25 s trasformato (Mega/Gigamax/Dynamax) con più danni e attacco proprio; alla fine scatena la Ultimate.",
  "cost": "Tempo di carica crescente con le cariche già guadagnate; attira ondate dell'orda mentre carichi. Inutile se hai già 3 cariche."
 },
 {
  "key": "altare-sfida",
  "name": "Altare della sfida",
  "kind": "altar",
  "trigger": "Interagisci (E). Generato all'inizio di ogni zona (classica) su tutte le mappe classiche; quantità per zona: ~2 (Sopravvivenza ~1, rigenera dopo 240 s).",
  "reward": "Mega Ball (gratis, strumenti migliori) accanto all'altare + Incenso.",
  "cost": "Evoca 8+3×zona Pokémon di una specie (1+⌊zona/2⌋ élite) attorno a te; devi sconfiggerli tutti."
 },
 {
  "key": "altare-maledetto",
  "name": "Altare maledetto",
  "kind": "altar",
  "trigger": "Interagisci. 1 per zona (anche in Sopravvivenza).",
  "reward": "Uno strumento Raro o migliore.",
  "cost": "Permanente per il resto della partita: +15% nemici e +10% difficoltà."
 },
 {
  "key": "altare-gengar",
  "name": "Altare di Gengar",
  "kind": "altar",
  "trigger": "Interagisci. 1 per zona.",
  "reward": "+25% esperienza e +25% Pokédollari per il resto della partita.",
  "cost": "+20% difficoltà per il resto della partita (cumulabile: uno per zona).",
  "only": "classic"
 },
 {
  "key": "altare-guardiano",
  "name": "Altare del guardiano",
  "kind": "boss",
  "trigger": "Interagisci quando vuoi: risveglia il guardiano della zona (in zona 3 senza santuario: il leggendario). Prima puoi applicare 0–3 Sigilli della Sfida.",
  "reward": "Sconfiggere il guardiano apre il portale per la zona successiva e lascia una Mega Ball (freccia e minimappa la indicano); a volte Bonkoin (max 3 a partita); dà Incenso.",
  "cost": "Combattimento boss. I PS del boss si adattano al tuo DPS: maxPS = max(base, min(4×base, DPS×secondi×(1+0,15×difficoltà)×stat difficoltà)) con secondi = 40/50/60 per i guardiani di zona 1/2/3 e 60 per il leggendario. Più 'difficoltà' (Gengar, maledetto, Poké Ball maledetta) = boss più lunghi."
 },
 {
  "key": "sigilli-sfida",
  "name": "Sigilli della Sfida",
  "kind": "other",
  "trigger": "Scelti (0–3) al momento di risvegliare un guardiano o il leggendario.",
  "reward": "Ogni sigillo mantenuto fino alla vittoria: +1 Mega Ball, +15 Polvere Stellare, +0,1 a tutti i round dei Tempi Supplementari.",
  "cost": "Boss più duro (sigilli: Agilità, Anticura, Doppio Team, Furia, Orda, Orologio…). Se scade il tempo, il boss non dà più i premi dei sigilli."
 },
 {
  "key": "grido-rhydon",
  "name": "Grido di Rhydon",
  "kind": "altar",
  "trigger": "Interagisci con il totem di Rhydon prima di risvegliare il guardiano; fino a 3 grida per zona.",
  "reward": "Per ogni grido: +1 Mega Ball quando sconfiggi il guardiano.",
  "cost": "Per ogni grido il guardiano ha +30% PS, +12% danni e più scorte élite (cumulativo: ×3 = +90% PS, +36% danni).",
  "only": "classic"
 },
 {
  "key": "altare-porygon",
  "name": "Altare di Porygon",
  "kind": "altar",
  "trigger": "Interagisci; 1 per zona; una sola scelta.",
  "reward": "Scegli 1 di 3 'ricompilazioni': una statistica sale per il resto della partita. Valori: danni +30%, vel. attacco +25%, PS max +25%, velocità +20%, critico +15%, area +30%, esperienza +40%, rigenerazione +2,5, armatura +20, prob. stati +40%, fortuna +40.",
  "cost": "Un'altra statistica scende: danni −15%, vel. attacco −12%, PS −15%, velocità −10%, critico −8%, area −15%, esperienza −20%, rigenerazione −40%, prob. stati −20% (la fortuna non ha malus)."
 },
 {
  "key": "rovine-fossile",
  "name": "Rovine del Fossile",
  "kind": "altar",
  "trigger": "Interagisci; 1 per zona; scegli un fossile.",
  "reward": "Fossile Helix: scegli tra 2 strumenti epici o migliori. Fossile Domo: una benedizione ancestrale (leggendaria ×1,5). Ambra Antica: Aerodactyl revive e combatte con te per il resto della partita.",
  "cost": "PS massimi permanenti: −15% (Helix), −20% (Domo), −25% (Ambra)."
 },
 {
  "key": "dojo-karate",
  "name": "Dojo Karate",
  "kind": "altar",
  "trigger": "Interagisci; scegli una prova e la benedizione per cui combatti (1 per zona; in Sopravvivenza riapre dopo 300 s).",
  "reward": "La benedizione (statistica) scelta, se superi la prova.",
  "cost": "Prove: resistere N s nel cerchio sotto ondate, non farsi toccare dai lottatori, sconfiggere N lottatori (anche élite) entro N s, Raffica (max 400/700/1000 KO secondo la cintura). Se fallisci, il dojo chiude."
 },
 {
  "key": "nido-uovo",
  "name": "Nido con Uovo Pokémon",
  "kind": "collectible",
  "trigger": "Interagisci con il nido (1 per zona); puoi portare un solo uovo alla volta.",
  "reward": "L'uovo ti segue e si schiude dopo 200/300/400 KO (zona 1/2/3): il Pokémon (forma base di una specie della zona) combatte con te.",
  "cost": "Nessun costo diretto; richiede KO."
 },
 {
  "key": "macchina-bill",
  "name": "Macchina di Bill",
  "kind": "shop",
  "trigger": "Interagisci con due mosse a livello 8 (max). 1 per zona (in co-op si riattiva dopo 660 s, in Staffetta dopo 300 s).",
  "reward": "Fusione: due attacchi lv. 8 diventano uno più forte e liberano uno slot; oppure Unione (due attacchi in uno slot, bonus casuale).",
  "cost": "Richiede due mosse al massimo; mosse di clima/potenziamento non si fondono (salvo la loro fusione firma)."
 },
 {
  "key": "ditto",
  "name": "Ditto (clona uno strumento)",
  "kind": "shop",
  "trigger": "Interagisci con almeno uno strumento: scegli quale copiare. 1 per zona (2 in Sopravvivenza, rigenera dopo 150 s).",
  "reward": "Una copia di uno dei tuoi strumenti (non copia quelli già al massimo).",
  "cost": "Nessuno."
 },
 {
  "key": "hypno",
  "name": "Hypno (dimentica mosse)",
  "kind": "shop",
  "trigger": "Interagisci; 1 per zona (riutilizzabile).",
  "reward": "Dimentichi una mossa o vitamina; una volta per zona (ogni 10 min in Sopravvivenza) ti offre 3 mosse per lo slot libero (una tra i preferiti, se può).",
  "cost": "Dimenticare costa ₽."
 },
 {
  "key": "negozio-meowth",
  "name": "Negozio di Meowth",
  "kind": "shop",
  "trigger": "Meowth fisso: 1 per zona in classica. Inoltre 'Meowth in visita' arriva ogni pochi minuti e se ne va dopo 45 s.",
  "reward": "Compra strumenti (anche quelli del tuo Piano build), vendi, rinnova l'assortimento.",
  "cost": "₽; Meowth alza i prezzi se compri molto da lui senza aprire Poké Ball; rinnovare costa ₽."
 },
 {
  "key": "slot-machine",
  "name": "Slot machine (Casinò Rocket)",
  "kind": "shop",
  "trigger": "Interagisci; ~2 per zona (1 in Sopravvivenza). Tieni premuto E per girare; Casinò ×10 e Massimo (fino a 100 giri).",
  "reward": "Premi in strumenti (rete di sicurezza: premio assicurato dopo una serie negativa).",
  "cost": "Costo per giro = max(5, round(40 × 2^(zona−1) × 1,08^(giri già fatti) × …)) ₽: 40/80/160 ₽ base in zona 1/2/3, +8% a ogni giro."
 },
 {
  "key": "snorlax",
  "name": "Snorlax (benedizione o ₽)",
  "kind": "other",
  "trigger": "Interagisci per svegliarlo; 2 per zona (1 in Sopravvivenza, rigenera dopo 240 s).",
  "reward": "Benedizione di Snorlax con probabilità min(85%, 50%×fortuna); altrimenti ₽ = max(30×zona, ½ del prezzo attuale di una Poké Ball).",
  "cost": "Nessuno."
 },
 {
  "key": "magnemite",
  "name": "Magnemite (attira esperienza)",
  "kind": "collectible",
  "trigger": "Interagisci; 2 per zona (1 in Sopravvivenza).",
  "reward": "Attira tutte le caramelle esperienza della mappa.",
  "cost": "Nessuno."
 },
 {
  "key": "bacche-aranja",
  "name": "Bacche Arancia",
  "kind": "collectible",
  "trigger": "Interagisci; ~5 per zona (~4 in Sopravvivenza, rigenerano dopo 120 s).",
  "reward": "Cura il 50% dei PS massimi.",
  "cost": "Nessuno."
 },
 {
  "key": "roccia-oro",
  "name": "Roccia d'oro (Spaccaroccia)",
  "kind": "collectible",
  "trigger": "Interagisci; ~14 per zona (~8 in Sopravvivenza, rigenerano dopo 180 s).",
  "reward": "₽ = 6–14 × max(zona, prezzo Poké Ball/90); 15%×fortuna di far cadere cura, magnete o bomba.",
  "cost": "Nessuno (solo deviazione)."
 },
 {
  "key": "gabbia",
  "name": "Gabbia",
  "kind": "capture",
  "trigger": "Paga per liberare il Pokémon; ~2 per zona.",
  "reward": "+25 ricerca sulla sua famiglia e +50% dell'esperienza necessaria al livello.",
  "cost": "20 + 10×zona ₽ (30/40/50).",
  "only": "classic"
 },
 {
  "key": "fungo-rimbalzo",
  "name": "Fungo rimbalzo",
  "kind": "zone",
  "trigger": "Calpestalo: ti lancia su una terrazza più alta (solo mappe con 'relief'; nei dati solo il Bosco Smeraldo). Ricarica 25 s.",
  "reward": "Spostamento rapido verticale.",
  "cost": "Nessuno.",
  "maps": [
   "forest"
  ]
 },
 {
  "key": "poke-ball",
  "name": "Poké Ball (a pagamento)",
  "kind": "collectible",
  "trigger": "Apri con ₽; ~14 per zona (~8 in Sopravvivenza).",
  "reward": "Scegli 1 di 3 strumenti (in Sopravvivenza 1).",
  "cost": "Prezzo base 18 ₽ che sale a ogni Poké Ball pagata (formula esponenziale qo(n)); −8% per Granpepita (fino a −40%), −fino a 25% con la fortuna."
 },
 {
  "key": "mega-ball",
  "name": "Mega Ball (ES «Super Ball»)",
  "kind": "collectible",
  "trigger": "Gratis. ~3 per zona sulla mappa (~2 in Sopravvivenza) + dagli altari della sfida, guardiani, grida di Rhydon, sigilli, Dominanti, Alfa delle fenditure, rifornimenti dal cielo.",
  "reward": "Strumento migliore della Poké Ball normale, gratis.",
  "cost": "Nessuno; il gioco ti avvisa se ne lasci una vicino al portale."
 },
 {
  "key": "poke-ball-maledetta",
  "name": "Poké Ball maledetta",
  "kind": "collectible",
  "trigger": "Gratis; ~2 per zona (~1 in Sopravvivenza).",
  "reward": "Strumento gratis (con prob. min(80%, 40%×fortuna) un esito migliore: parametro 2 invece di 1).",
  "cost": "Imboscata di 4+2×zona fantasmi (1 élite) e +5% difficoltà permanente."
 },
 {
  "key": "rifornimento",
  "name": "Rifornimento dal cielo",
  "kind": "event",
  "trigger": "Casuale in Sopravvivenza.",
  "reward": "65%: una Poké Ball (15%: Mega Ball); altrimenti un oggetto a terra (magnete, repellente, cura, bomba).",
  "cost": "Nessuno.",
  "only": "survival"
 },
 {
  "key": "dominante",
  "name": "Pokémon Dominante (totem)",
  "kind": "boss",
  "trigger": "Compare da solo secondo il timeline della zona: zona 1 a ~290 s e 420 s; zone 2–3 a ~255 s e 420 s; +510 s in Incubo (anticipati in difficoltà alta). Chiama Pokémon del suo tipo; si infuria sotto una soglia di PS.",
  "reward": "Scegli una benedizione ('Aura del Dominante') + una Poké Ball gratis + 10 mucchi di monete da ⌈(3+3×zona)×moltiplicatore ₽⌉ + Incenso.",
  "cost": "Mini-boss con PS adattati al tuo DPS (18/22/26 s di DPS nelle zone 1/2/3)."
 },
 {
  "key": "evocatore",
  "name": "Pokémon Evocatore (summoner)",
  "kind": "boss",
  "trigger": "Compare a ~360 s della zona, lontano (34–46 m), immobile, chiama la sua famiglia; se ne va dopo 75 s; può nascondersi altrove (segui la freccia).",
  "reward": "Tutti i suoi scagnozzi svengono, 1 caramella, 8 mucchi di monete, Incenso.",
  "cost": "Devi raggiungerlo prima che se ne vada (PS = 10/12/14 s di DPS)."
 },
 {
  "key": "alfa",
  "name": "Pokémon Alfa",
  "kind": "capture",
  "trigger": "Compare a ~150, 330, 480 s di ogni zona (+240 s con Miele dallo Zaino). Indebolito, hai pochi secondi per lanciare una Friend Ball.",
  "reward": "Combatte con te per il resto della partita (max 2 Alfa, 3 col Laboratorio). Alcuni danno Incenso.",
  "cost": "Gigante e resistente."
 },
 {
  "key": "fenditura-incenso",
  "name": "Fenditura (Incenso)",
  "kind": "zone",
  "trigger": "Accumula Incenso (Dominanti, Evocatori, guardiani, altari della sfida, alcuni Alfa; max 3) e brucialo con C. Comune/Rara/Epica/Leggendaria. Con 3 Incensi, X apre una Fenditura fusa (Rara+).",
  "reward": "Ondate di un tipo e alla fine il suo Alfa: Mega Ball, Caramelle Rare, monete e 1 Reliquia su 3 (32+ Reliquie, 3 slot). Fenditura fusa in co-op: 5 Mega Ball a testa e una carta Reliquia in più.",
  "cost": "Tempo reale speso (ma l'orologio della zona si ferma dentro); l'Alfa va battuto entro un tempo limite. Dopo 15 s di ondate puoi chiamare l'Alfa prima (E)."
 },
 {
  "key": "cattura-lega",
  "name": "Incontro selvatico (membro della Lega / cromatico)",
  "kind": "capture",
  "trigger": "Completata la sfida di un Pokémon, compare selvatico nella partita successiva (contorno + freccia), circa 50–120 s dopo l'inizio. Cromatici: ~1 partita su 5 (Pietralbore lo garantisce in zona 1).",
  "reward": "Si unisce alla Lega (giocabile), Polvere Stellare, può combattere con te; cromatico = aspetto. Se lo lasci andare: Poké Ball gratis e Caramella Rara.",
  "cost": "Fugge dopo 150 s (240 s se leggendario) se non lo indebolisci; da indebolito hai 10 s e 3 lanci (ognuno più facile). Master Ball = cattura sicura."
 },
 {
  "key": "santuario-leggendario",
  "name": "Santuario e leggendario della mappa",
  "kind": "boss",
  "trigger": "Dopo il guardiano di zona 3, il portale porta al santuario. Scegli 'Percorso classico' (combatti il leggendario) o 'Percorso rapido' (direttamente ai Tempi Supplementari).",
  "reward": "Classico: combattimento, sue Mega Ball e sigilli, conta per Contro il tempo, cattura (i leggendari della Lega si uniscono appena indeboliti; Poké Ball solo per il cromatico), obiettivi. Rapido: la mappa conta come completata.",
  "cost": "Il leggendario ha 3 fasi (66% e 33%) con barriera: in ogni fase i PS non possono scendere sotto una soglia che cala in 18 s, + 2,6 s di immunità a ogni cambio fase. Percorso rapido: niente leggendario, NON conta per Contro il tempo.",
  "only": "classic"
 },
 {
  "key": "tempi-supplementari",
  "name": "Tempi Supplementari (Prórroga)",
  "kind": "zone",
  "trigger": "Dopo il leggendario tocca di nuovo il santuario (o percorso rapido). Round contro l'orda; puoi incassare uscendo dal portale.",
  "reward": "Moltiplicatore dei KO per la classifica (+0,1 per sigillo mantenuto; offerte come Pleamar +0,5). Fino al round 16 invariato, poi fino al 24 con orda molto più rapida.",
  "cost": "La marea: perdi PS ogni secondo e ti curi sempre meno; il santuario si chiude. Se cadi perdi l'extra ('Incassi o continui?').",
  "only": "classic"
 },
 {
  "key": "sciame-finale",
  "name": "Sciame Finale e Crollo",
  "kind": "zone",
  "trigger": "Ogni zona dura 10 minuti di orologio di zona: a 600 s arriva lo Sciame Finale. Il Crollo inizia dopo 8 minuti di Sciame (zone 1–2) o 10 minuti (zona 3).",
  "reward": "Nessuno (i KO continuano a contare).",
  "cost": "Selvatici sempre più forti e veloci; nel Crollo perdi una quantità fissa di PS al secondo che cresce ogni minuto, cure dimezzate. 'Non restare a fare farming.'",
  "only": "classic"
 },
 {
  "key": "serie-ko",
  "name": "Serie di KO",
  "kind": "other",
  "trigger": "KO consecutivi con meno di 3 s tra uno e l'altro.",
  "reward": "₽, magnete di caramelle e PS ai traguardi ×10, ×25, ×50, ×100…",
  "cost": "Nessuno."
 },
 {
  "key": "ondate-timeline",
  "name": "Ondate programmate (Sciame, Fuga, Stormo, Élite)",
  "kind": "event",
  "trigger": "Timeline per zona: Sciame/Fuga precipitosa a ~235 s (zona 1) o 200 s, Sciame a 390 s, Fuga a 520 s; ondate élite a ~330/270 s e 450 s (4+2×zona élite).",
  "reward": "KO e drop (esperienza).",
  "cost": "Pressione; la Fuga precipitosa va schivata."
 },
 {
  "key": "evento-nebbia",
  "name": "Nebbia spettrale",
  "kind": "event",
  "trigger": "Evento casuale della zona (1 in zona 1, 2 nelle zone 2–3; ognuno max 1 volta per zona). Dura 45 s.",
  "reward": "KO extra (spettri).",
  "cost": "Visibilità ridotta, più nemici (fantasmi/Zubat)."
 },
 {
  "key": "evento-tempesta",
  "name": "Tempesta elettrica",
  "kind": "event",
  "trigger": "Evento casuale, 40 s.",
  "reward": "KO extra.",
  "cost": "Cadono fulmini: allontanati dai segni gialli."
 },
 {
  "key": "evento-eclissi",
  "name": "Eclissi",
  "kind": "event",
  "trigger": "Evento casuale, 40 s.",
  "reward": "Escono Pokémon notturni e qualche cromatico (più probabilità di cattura cromatica).",
  "cost": "+12% élite."
 },
 {
  "key": "meowth-dorato",
  "name": "Meowth dorato",
  "kind": "event",
  "trigger": "Evento casuale (peso 0,8), 25 s: un Meowth veloce scappa.",
  "reward": "Monete a ogni colpo (⌈(2+2×zona)×mult⌉); se lo sconfiggi 30 mucchi da ⌈(4+4×zona)×mult⌉ ₽ ('Giorno di Paga').",
  "cost": "Inseguimento."
 },
 {
  "key": "tromba-marina",
  "name": "Tromba marina",
  "kind": "event",
  "trigger": "Evento di mappa casuale.",
  "reward": "Cattura fino a 30 Pokémon e li scaglia (35% + 45% dei loro PS max); ti lancia in aria con 1,2 s di invulnerabilità.",
  "cost": "Nessuno evidente.",
  "maps": [
   "coast"
  ]
 },
 {
  "key": "bufera",
  "name": "Bufera (Ventisca)",
  "kind": "event",
  "trigger": "Evento di mappa casuale.",
  "reward": "—",
  "cost": "Il vento ti spinge e quasi non si vede: riparati dietro rocce e scogliere, non restare fermo.",
  "maps": [
   "glacier"
  ]
 },
 {
  "key": "echi-del-tempo",
  "name": "Echi del tempo (germogli di Celebi)",
  "kind": "event",
  "trigger": "Evento di mappa: vai ai cerchi di luce e restaci sopra.",
  "reward": "Ogni germoglio diventa un albero antico con aura (Cura, Danni o Velocità), per tutta la squadra.",
  "cost": "Tempo fermo nei cerchi.",
  "maps": [
   "encina"
  ]
 },
 {
  "key": "bestie-leggendarie",
  "name": "Bestie leggendarie (Raikou, Entei, Suicune)",
  "kind": "capture",
  "trigger": "Una bestia corre per la valle: seguila e colpiscila per riempire il tracciamento.",
  "reward": "Scia: tempesta = ti carica di energia, fiamme = ti accende, acqua = ti cura; a tracciamento pieno 'Ciuffo della bestia leggendaria' (regalo). Obiettivi di tracciamento.",
  "cost": "Inseguimento; fugge all'orizzonte.",
  "maps": [
   "iris"
  ]
 },
 {
  "key": "antenne-rocket",
  "name": "Antenne del Segnale Rocket",
  "kind": "event",
  "trigger": "Tieni premuto E per sintonizzare un'antenna.",
  "reward": "I selvatici della sua zona restano confusi; se la segnale si interrompe ('Blackout') nessuno è infuriato e cadono sfere d'esperienza. Senza l'antenna maestra Suicune perde la sua furia.",
  "cost": "Interruzioni; 'Il Team Rocket contrattacca'; l'antenna si surriscalda.",
  "maps": [
   "furia"
  ]
 },
 {
  "key": "valanga-delibird",
  "name": "Valanga e regali di Delibird",
  "kind": "event",
  "trigger": "Evento di mappa: frana di massi; Delibird lascia cadere regali.",
  "reward": "Massi che rotolano contro l'orda ('Birilli ×n'); regali da aprire.",
  "cost": "Esci dalla striscia segnata o sali su una terrazza; alcuni regali esplodono.",
  "maps": [
   "plateado"
  ]
 },
 {
  "key": "eruzione",
  "name": "Eruzione / Acque termali",
  "kind": "event",
  "trigger": "Evento di mappa (attribuzione all'Isola Cannella dedotta dal testo 'vulcano/lava/acque termali').",
  "reward": "Acque termali (effetto non descritto oltre al nome).",
  "cost": "Bombe di lava: schivale e allontanati dai segni.",
  "maps": [
   "canela"
  ]
 },
 {
  "key": "marea-costa",
  "name": "Marea (Costa Tempesta)",
  "kind": "zone",
  "trigger": "Periodica sulla Costa / santuario di Zapdos.",
  "reward": "Bassa marea: lascia perle sulla sabbia.",
  "cost": "Alta marea: l'acqua ti rallenta e inonda le spiagge.",
  "maps": [
   "coast"
  ]
 },
 {
  "key": "cristalli-grotta",
  "name": "Cristalli della Grotta Celeste",
  "kind": "collectible",
  "trigger": "Raccoglibili nella Grotta Celeste.",
  "reward": "Non descritto nei testi trovati (esiste l'obiettivo «Raccogli 100 cristalli nella Grotta Celeste»).",
  "cost": "",
  "maps": [
   "cave"
  ]
 },
 {
  "key": "clima",
  "name": "Clima della zona",
  "kind": "other",
  "trigger": "A ogni zona il clima base è estratto a caso dal pool della mappa (i duplicati pesano di più); alcune abilità lo impongono.",
  "reward": "Attacchi dei tipi potenziati ×1,3 danni: Pioggia Acqua/Elettro, Sole Fuoco/Erba, Sabbia Roccia/Terra/Acciaio, Grandine Ghiaccio, Nebbia Spettro/Buio, Cenere Fuoco/Drago.",
  "cost": "Tipi penalizzati ×0,75: Pioggia Fuoco, Sole Acqua, Cenere Ghiaccio."
 },
 {
  "key": "frammento-cometa",
  "name": "Frammento di cometa",
  "kind": "altar",
  "trigger": "Cade ogni 100–140 s; caricalo prima che si spenga (60 s).",
  "reward": "Come un altare (3 offerte, 1 scelta, rarità min 1).",
  "cost": "Carica 10 s, attira 2 ondate.",
  "only": "survival"
 },
 {
  "key": "portale-migrazione",
  "name": "Portale di migrazione",
  "kind": "zone",
  "trigger": "Ogni 660 s compare un portale aperto 90 s (non con boss vivo).",
  "reward": "Terre nuove con tutto da scoprire (nuovi altari, Poké Ball…).",
  "cost": "Devi raggiungerlo in 90 s; prima devi battere il boss.",
  "only": "survival"
 },
 {
  "key": "portale-ritirata",
  "name": "Portale di ritirata",
  "kind": "zone",
  "trigger": "Dal minuto 40, ogni 5 min, aperto 45 s.",
  "reward": "Termini la partita con onore e Polvere ×1,5.",
  "cost": "Chiude la partita.",
  "only": "survival"
 },
 {
  "key": "crepe-straripanti",
  "name": "Crepe straripanti",
  "kind": "zone",
  "trigger": "Dal minuto 8 si aprono da sole: sigillale sconfiggendo il loro Alfa (intervallo 240 s che scende di 6 s/min, minimo 45 s).",
  "reward": "Premi della fenditura (Reliquie ecc.).",
  "cost": "Se non le sigilli, l'orda si rafforza (inferenza da 'straripanti').",
  "only": "survival"
 },
 {
  "key": "boss-sopravvivenza",
  "name": "Boss a tappe in Sopravvivenza",
  "kind": "boss",
  "trigger": "Un boss ogni 5 minuti; ogni 3° (15 min, 45 min…) è un leggendario; il 7° (35 min) è Mewtwo. Fasi dell'orda a 12 e 24 min; Cataclisma 30 min, Apocalisse 40 min, Crollo 60–90 min.",
  "reward": "Dopo ogni boss un Patto (scegli 1 di 3: bonus + malus, es. Patto Avido: ₽ subito e +30% ₽ ma Poké Ball +50%).",
  "cost": "Devi batterlo per poter migrare.",
  "only": "survival"
 }
]

export const MAP_NOTES: Record<string, MapNotes> = {
 "forest": {
  "sanctuary": "Santuario del Bosco",
  "legendaryHow": "Mew: santuario, si unisce alla Lega appena indebolito (testo esplicito)",
  "guardians": [
   [
    "scyther",
    "raichu",
    "golduck"
   ],
   [
    "pinsir",
    "poliwrath",
    "persian"
   ],
   [
    "nidoking",
    "golem",
    "arcanine"
   ]
  ],
  "totems": [
   [
    "raticate",
    "parasect",
    "arbok",
    "pidgeotto"
   ],
   [
    "victreebel",
    "pidgeot",
    "venomoth",
    "kangaskhan"
   ],
   [
    "fearow",
    "clefable",
    "weezing",
    "tangela"
   ]
  ],
  "summoners": [
   [
    "butterfree",
    "beedrill"
   ],
   [
    "nidorina",
    "nidorino"
   ],
   [
    "exeggutor",
    "vileplume"
   ]
  ],
  "weather": [
   "clear",
   "clear",
   "rain"
  ],
  "events": [
   "fungo-rimbalzo"
  ]
 },
 "desert": {
  "sanctuary": "Santuario del Deserto",
  "legendaryHow": "Moltres: santuario; si unisce alla Lega appena indebolito (testo esplicito)",
  "guardians": [
   [
    "sandslash",
    "hitmonlee",
    "dodrio"
   ],
   [
    "marowak",
    "machamp",
    "rhydon"
   ],
   [
    "nidoqueen",
    "aerodactyl",
    "dragonite"
   ]
  ],
  "totems": [
   [
    "primeape",
    "onix",
    "graveler"
   ],
   [
    "hitmonchan",
    "rhyhorn",
    "kabutops"
   ],
   [
    "tauros",
    "rapidash",
    "omastar"
   ]
  ],
  "summoners": [
   [
    "dugtrio",
    "graveler"
   ],
   [
    "nidoking",
    "graveler"
   ],
   [
    "dugtrio",
    "nidoking",
    "golem"
   ]
  ],
  "weather": [
   "clear",
   "sand",
   "sun"
  ],
  "events": []
 },
 "coast": {
  "sanctuary": "Capo Tuono",
  "legendaryHow": "Zapdos: santuario Capo Tuono; si unisce appena indebolito (testo esplicito)",
  "guardians": [
   [
    "kingler",
    "electrode"
   ],
   [
    "gyarados",
    "tentacruel"
   ],
   [
    "starmie",
    "electabuzz"
   ]
  ],
  "totems": [
   [
    "golduck",
    "fearow",
    "seadra",
    "raichu"
   ],
   [
    "magneton",
    "seaking",
    "dodrio",
    "poliwrath"
   ],
   [
    "dragonair",
    "kabutops",
    "omastar",
    "jolteon"
   ]
  ],
  "summoners": [
   [
    "seaking",
    "poliwhirl"
   ],
   [
    "golduck",
    "magneton"
   ],
   [
    "seadra",
    "kingler"
   ]
  ],
  "weather": [
   "clear",
   "rain",
   "clear"
  ],
  "events": [
   "tromba-marina",
   "marea-costa"
  ]
 },
 "glacier": {
  "sanctuary": "Lago Celeste",
  "legendaryHow": "Articuno: santuario; si unisce appena indebolito (testo esplicito)",
  "guardians": [
   [
    "dewgong",
    "hypno"
   ],
   [
    "cloyster",
    "jynx"
   ],
   [
    "lapras",
    "alakazam"
   ]
  ],
  "totems": [
   [
    "slowbro",
    "kadabra",
    "wigglytuff",
    "golbat"
   ],
   [
    "clefable",
    "mr-mime",
    "vaporeon",
    "golem"
   ],
   [
    "snorlax",
    "dragonair",
    "blastoise",
    "poliwrath"
   ]
  ],
  "summoners": [
   [
    "golbat",
    "kadabra"
   ],
   [
    "dewgong",
    "slowbro"
   ],
   [
    "blastoise",
    "dragonite"
   ]
  ],
  "weather": [
   "clear",
   "hail",
   "clear"
  ],
  "events": [
   "bufera"
  ]
 },
 "canela": {
  "sanctuary": "Cratere di Cannella",
  "legendaryHow": "Charizard (dato `legendaries:[6]`): combattimento nel Cratere di Cannella; regola di cattura non descritta specificamente",
  "guardians": [
   [
    "rapidash",
    "ninetales"
   ],
   [
    "magmar",
    "porygon"
   ],
   [
    "flareon",
    "muk"
   ]
  ],
  "totems": [
   [
    "raticate",
    "seadra",
    "charmeleon"
   ],
   [
    "weezing",
    "arcanine",
    "golbat"
   ],
   [
    "omastar",
    "kabutops",
    "aerodactyl"
   ]
  ],
  "summoners": [
   [
    "tentacruel",
    "starmie"
   ],
   [
    "weezing",
    "golbat"
   ],
   [
    "charmeleon",
    "muk"
   ]
  ],
  "weather": [
   "clear",
   "ash",
   "sun"
  ],
  "events": [
   "eruzione"
  ]
 },
 "cave": {
  "sanctuary": "Fondo della Grotta",
  "legendaryHow": "Mewtwo: Fondo della Grotta; si unisce appena indebolito (testo esplicito)",
  "guardians": [
   [
    "lickitung",
    "jigglypuff"
   ],
   [
    "chansey",
    "ditto"
   ],
   [
    "venusaur",
    "blastoise"
   ]
  ],
  "totems": [
   [
    "golbat",
    "parasect",
    "machoke",
    "magneton"
   ],
   [
    "kadabra",
    "venomoth",
    "rhydon",
    "dodrio"
   ],
   [
    "machamp",
    "golem",
    "raichu",
    "marowak"
   ]
  ],
  "summoners": [
   [
    "golbat",
    "graveler"
   ],
   [
    "kadabra",
    "magneton"
   ],
   [
    "machamp",
    "golem"
   ]
  ],
  "weather": [
   "clear"
  ],
  "events": [
   "cristalli-grotta"
  ]
 },
 "encina": {
  "sanctuary": "Santuario del Tempo",
  "legendaryHow": "Celebi: santuario del Tempo; regola di cattura non descritta specificamente (il codice tratta allo stesso modo ogni leggendario: inferenza)",
  "guardians": [
   [
    "ariados",
    "jumpluff"
   ],
   [
    "heracross",
    "togetic"
   ],
   [
    "forretress",
    "wobbuffet"
   ]
  ],
  "totems": [
   [
    "ledian",
    "furret",
    "politoed",
    "slowking"
   ],
   [
    "bellossom",
    "granbull",
    "noctowl",
    "girafarig"
   ],
   [
    "xatu",
    "scizor",
    "ampharos",
    "hitmontop"
   ]
  ],
  "summoners": [
   [
    "azumarill",
    "quagsire"
   ],
   [
    "jumpluff",
    "ariados"
   ],
   [
    "granbull",
    "noctowl"
   ]
  ],
  "weather": [
   "clear",
   "clear",
   "rain"
  ],
  "events": [
   "echi-del-tempo"
  ]
 },
 "iris": {
  "sanctuary": "Cima della Torre Latta",
  "legendaryHow": "Ho-Oh: Cima della Torre Latta; regola di cattura non descritta specificamente (inferenza: come gli altri leggendari)",
  "guardians": [
   [
    "ursaring",
    "stantler"
   ],
   [
    "houndoom",
    "misdreavus"
   ],
   [
    "xatu",
    "umbreon"
   ]
  ],
  "totems": [
   [
    "ariados",
    "granbull",
    "girafarig",
    "sudowoodo"
   ],
   [
    "magcargo",
    "murkrow",
    "ledian",
    "hitmontop"
   ],
   [
    "ampharos",
    "togetic",
    "espeon",
    "ursaring"
   ]
  ],
  "summoners": [
   [
    "furret",
    "noctowl"
   ],
   [
    "ursaring",
    "jumpluff"
   ],
   [
    "magcargo",
    "granbull"
   ]
  ],
  "weather": [
   "clear",
   "clear",
   "fog"
  ],
  "events": [
   "bestie-leggendarie"
  ]
 },
 "furia": {
  "sanctuary": "L'Occhio del Lago",
  "legendaryHow": "Suicune: Occhio del Lago; senza l antenna maestra perde la sua furia; regola di cattura non descritta specificamente",
  "guardians": [
   [
    "quagsire",
    "octillery"
   ],
   [
    "lanturn",
    "mantine"
   ],
   [
    "gyarados",
    "kingdra",
    "crobat"
   ]
  ],
  "totems": [
   [
    "azumarill",
    "politoed",
    "quagsire",
    "seaking"
   ],
   [
    "lanturn",
    "octillery",
    "houndoom",
    "murkrow"
   ],
   [
    "dragonair",
    "slowking",
    "weezing",
    "mantine"
   ]
  ],
  "summoners": [
   [
    "azumarill",
    "quagsire"
   ],
   [
    "octillery",
    "lanturn"
   ],
   [
    "gyarados",
    "houndoom"
   ]
  ],
  "weather": [
   "rain",
   "clear",
   "rain"
  ],
  "events": [
   "antenne-rocket"
  ]
 },
 "plateado": {
  "sanctuary": "Vetta del Monte Argento",
  "legendaryHow": "Entei: Vetta del Monte Argento; regola di cattura non descritta specificamente",
  "guardians": [
   [
    "sneasel",
    "piloswine"
   ],
   [
    "skarmory",
    "steelix"
   ],
   [
    "tyranitar",
    "scizor",
    "pupitar"
   ]
  ],
  "totems": [
   [
    "ursaring",
    "donphan",
    "piloswine",
    "golem"
   ],
   [
    "houndoom",
    "magneton",
    "machamp",
    "sudowoodo"
   ],
   [
    "steelix",
    "skarmory",
    "hitmontop",
    "pupitar"
   ]
  ],
  "summoners": [
   [
    "ursaring",
    "piloswine"
   ],
   [
    "donphan",
    "golbat"
   ],
   [
    "pupitar",
    "houndoom"
   ]
  ],
  "weather": [
   "clear",
   "hail",
   "sand"
  ],
  "events": [
   "valanga-delibird"
  ]
 }
}

/**
 * Cosa fare in ogni zona, per modalità, nell'ordine in cui conviene. Speedrun = «Contro il tempo»
 * (vittoria più rapida). Danno massimo = la classifica classica, che conta i KO. Sopravvivenza = la
 * modalità senza zone, con boss ogni 5 minuti.
 */
export const ADVICE: Record<Objective, Advice[]> = {
  speed: [
    { activity: 'mega-ball', verdict: 'fai', why: 'Strumenti migliori, gratis e senza tempo di attesa: prendi quelle sulla tua strada.', basis: 'gioco' },
    { activity: 'altare-porygon', verdict: 'fai', why: 'Un solo tocco: scegli danni +30% (o velocità d\'attacco +25%) per accorciare ogni combattimento.', basis: 'gioco' },
    { activity: 'macchina-bill', verdict: 'fai', why: 'La build usa Unioni: servono due mosse a livello 8 e la Macchina di Bill della zona.', basis: 'gioco', needsUnions: true },
    { activity: 'snorlax', verdict: 'fai', why: 'Benedizione o ₽ senza costi: conviene se è vicino al percorso.', basis: 'gioco' },
    { activity: 'ditto', verdict: 'fai', why: 'Copia lo strumento più forte della build, senza costi.', basis: 'gioco' },
    { activity: 'altare-unown', verdict: 'fai', why: 'Solo i comuni e i rari (8–14 s di carica): sono le benedizioni più rapide.', basis: 'consiglio' },
    { activity: 'altare-guardiano', verdict: 'fai', why: 'Risveglialo appena la build regge: i suoi PS si adattano al tuo DPS, quindi aspettare non lo rende più facile.', basis: 'consiglio' },
    { activity: 'santuario-leggendario', verdict: 'fai', why: 'Scegli il «Percorso classico»: quello rapido non conta per Contro il tempo.', basis: 'gioco' },
    { activity: 'altare-potere', verdict: 'valuta', why: 'Costa tempo di carica e chiama l\'orda; vale solo se la Forma Massima (25 s) accorcia il guardiano o il leggendario.', basis: 'consiglio' },
    { activity: 'rovine-fossile', verdict: 'valuta', why: 'Helix dà 2 strumenti epici o migliori, ma toglie il 15% dei PS massimi per sempre.', basis: 'gioco' },
    { activity: 'fenditura-incenso', verdict: 'valuta', why: 'Dà una Reliquia, ma non è chiaro se il tempo passato dentro conta per Contro il tempo.', basis: 'consiglio' },
    { activity: 'grido-rhydon', verdict: 'evita', why: 'Ogni grido dà al guardiano +30% PS e +12% danni: combattimento più lungo.', basis: 'gioco' },
    { activity: 'altare-gengar', verdict: 'evita', why: '+20% difficoltà per il resto della partita: boss più lunghi.', basis: 'gioco' },
    { activity: 'altare-maledetto', verdict: 'evita', why: '+15% nemici e +10% difficoltà per sempre.', basis: 'gioco' },
    { activity: 'poke-ball-maledetta', verdict: 'evita', why: 'Imboscata di fantasmi e +5% difficoltà per sempre.', basis: 'gioco' },
    { activity: 'sigilli-sfida', verdict: 'evita', why: 'Rendono più duri guardiani e leggendario.', basis: 'gioco' },
    { activity: 'dojo-karate', verdict: 'evita', why: 'Prove lunghe per una sola benedizione.', basis: 'consiglio' },
    { activity: 'meowth-dorato', verdict: 'evita', why: 'Inseguimento per sole monete.', basis: 'consiglio' },
  ],
  damage: [
    { activity: 'mega-ball', verdict: 'fai', why: 'Strumenti migliori, gratis.', basis: 'gioco' },
    { activity: 'altare-porygon', verdict: 'fai', why: 'Scegli area +30% o danni +30%: più nemici colpiti, più KO.', basis: 'gioco' },
    { activity: 'macchina-bill', verdict: 'fai', why: 'La build usa Unioni: servono due mosse a livello 8 e la Macchina di Bill della zona.', basis: 'gioco', needsUnions: true },
    { activity: 'rovine-fossile', verdict: 'fai', why: 'Helix: 2 strumenti epici o migliori (al prezzo del 15% dei PS massimi).', basis: 'gioco' },
    { activity: 'altare-potere', verdict: 'fai', why: 'La Forma Massima dà più danni per 25 s e chiude con la Ultimate.', basis: 'gioco' },
    { activity: 'altare-unown', verdict: 'fai', why: 'Ogni benedizione di danno o area si somma per tutta la partita.', basis: 'consiglio' },
    { activity: 'fenditura-incenso', verdict: 'fai', why: 'Reliquie, Mega Ball e Caramelle Rare: la build cresce prima.', basis: 'gioco' },
    { activity: 'sigilli-sfida', verdict: 'fai', why: 'Ogni sigillo mantenuto aggiunge +0,1 al moltiplicatore dei KO nei Tempi Supplementari.', basis: 'gioco' },
    { activity: 'tempi-supplementari', verdict: 'fai', why: 'Moltiplicano i KO della classifica: restaci finché reggi, poi esci dal portale.', basis: 'gioco' },
    { activity: 'altare-maledetto', verdict: 'valuta', why: '+15% nemici vuol dire più KO, ma anche +10% difficoltà per sempre.', basis: 'consiglio' },
    { activity: 'altare-gengar', verdict: 'valuta', why: '+25% esperienza e ₽ in cambio di +20% difficoltà: solo se la build regge.', basis: 'consiglio' },
    { activity: 'dojo-karate', verdict: 'valuta', why: 'Una benedizione a scelta se superi la prova.', basis: 'gioco' },
  ],
  survival: [
    { activity: 'altare-unown', verdict: 'fai', why: 'Benedizioni che si sommano e altari che si rigenerano: la fonte principale di statistiche.', basis: 'consiglio' },
    { activity: 'frammento-cometa', verdict: 'fai', why: 'Una benedizione a ogni cometa (carica di 10 s).', basis: 'gioco' },
    { activity: 'bacche-aranja', verdict: 'fai', why: 'Curano il 50% dei PS massimi e ricrescono.', basis: 'gioco' },
    { activity: 'altare-porygon', verdict: 'fai', why: 'Scegli PS massimi +25% o armatura +20.', basis: 'gioco' },
    { activity: 'dojo-karate', verdict: 'fai', why: 'Benedizione a scelta e il Dojo riapre dopo 5 minuti.', basis: 'gioco' },
    { activity: 'snorlax', verdict: 'fai', why: 'Benedizione o ₽, si rigenera.', basis: 'gioco' },
    { activity: 'macchina-bill', verdict: 'fai', why: 'La build usa Unioni: servono due mosse a livello 8 e la Macchina di Bill.', basis: 'gioco', needsUnions: true },
    { activity: 'altare-potere', verdict: 'fai', why: 'Fino a 3 cariche di Forma Massima per i boss a tappe.', basis: 'consiglio' },
    { activity: 'nido-uovo', verdict: 'fai', why: 'Un alleato che resta per tutta la partita.', basis: 'gioco' },
    { activity: 'crepe-straripanti', verdict: 'fai', why: 'Sigillale: danno Reliquie e tengono a bada l\'orda.', basis: 'consiglio' },
    { activity: 'boss-sopravvivenza', verdict: 'valuta', why: 'Ogni Patto ha un malus: scegli quello che pesa meno sulla build.', basis: 'gioco' },
    { activity: 'portale-ritirata', verdict: 'valuta', why: 'Polvere ×1,5 ma chiude la partita.', basis: 'gioco' },
    { activity: 'altare-maledetto', verdict: 'evita', why: '+15% nemici e +10% difficoltà per sempre, in una partita senza fine.', basis: 'consiglio' },
    { activity: 'poke-ball-maledetta', verdict: 'evita', why: '+5% difficoltà per sempre a ogni apertura.', basis: 'gioco' },
    { activity: 'rovine-fossile', verdict: 'evita', why: 'Tolgono dal 15% al 25% dei PS massimi per sempre.', basis: 'gioco' },
  ],
}
