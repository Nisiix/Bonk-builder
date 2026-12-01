<script setup lang="ts">
import { computed, ref } from 'vue'
import { ARMOR_IS_ESTIMATED, FUSION_IS_ESTIMATED } from '../../engine/combat'
import { categoryLines } from '../../engine/economy'
import { withoutLevels } from '../plainText'
import { splitPhaseNotes, stableOrder } from '../phaseNotes'
import { OBJECTIVE_LABEL, fmtPct } from '../../engine/optimizer'
import { PHASE_HELP, PHASE_HELP_SPEED, PHASE_LABEL } from '../../engine/phases'
import type { BuildPhase } from '../../engine/phases'
import type { ScoreBreakdown } from '../../engine/objectives'
import type { Build, Objective } from '../../engine/types'
import type { Store } from '../../store'
import type { Names } from '../names'
import { BLESSING_ELEMENT_NAME } from '../../engine/blessings'
import MapTake from '../components/MapTake.vue'
import GameCode from '../components/GameCode.vue'
import OverlayButton from '../components/OverlayButton.vue'
import Modal from '../components/Modal.vue'
import { gameIds } from '../../gameIds'
import StatSheet from '../components/StatSheet.vue'
import Contribution from '../components/Contribution.vue'
import type { ContributionTone } from '../components/Contribution.vue'
import Panel from '../components/Panel.vue'
import PillButton from '../components/PillButton.vue'
import ScoreBars from '../components/ScoreBars.vue'

const props = defineProps<{ store: Store; names: Names }>()

const TOP = 3
const s = props.store.state
// Un piano si mostra solo con l'obiettivo con cui è stato calcolato.
const plan = computed(() => (s.lastResult && s.planObjective ? { result: s.lastResult, objective: s.planObjective } : null))
const result = computed(() => plan.value?.result ?? null)
/** Fasi per l'overlay della build, con etichette brevi. */
const OVERLAY_LABEL: Record<BuildPhase['key'], string> = { inizio: 'Inizio', meta: 'Metà', fine: 'Fine' }
const overlayPhaseList = computed(() => (result.value?.phases ?? []).map(p => ({ ...p, label: OVERLAY_LABEL[p.key] })))
const objective = computed(() => plan.value?.objective ?? s.objective)

/** Le etichette delle vitamine del motore usano la chiave della statistica: qui il nome italiano. */
const contribLabel = (c: ScoreBreakdown['contributions'][number]) =>
  c.source.startsWith('vitamin:') ? `Vitamina: ${props.names.vitamin(c.source)}` : c.label

/** Tono dal testo mostrato (arrotondato): "+0%"/"+0,0%" è neutro. */
const toneOf = (pct: string): ContributionTone =>
  /^[+−]0(,0)?%$/.test(pct) ? 'zero' : pct.startsWith('−') ? 'neg' : 'pos'

/**
 * Contributi in parole semplici, come i passi del piano: e^Δ − 1 in percentuale del punteggio
 * dell'obiettivo. Se l'effetto non è modellato e il Δ è nullo → "non valutato: …", mai "+0%".
 */
const contributions = computed(() => {
  const r = result.value
  if (!r) return []
  const reasons = new Map<string, string[]>()
  for (const u of r.score.unmodeled) {
    const list = reasons.get(u.source) ?? []
    if (!list.includes(u.reason)) list.push(u.reason)
    reasons.set(u.source, list)
  }
  const label = OBJECTIVE_LABEL[objective.value]
  const estimated = new Set(r.score.estimatedSources)
  // economia e categoria neutra: un Δ nullo mostra la categoria, mai "+0%"
  const other = new Map<string, string>()
  for (const u of [...r.score.economy, ...r.score.neutral]) if (!other.has(u.source)) other.set(u.source, u.reason)
  return r.score.contributions.map(c => {
    const why = reasons.get(c.source)
    if (why && Math.abs(c.delta) < 1e-9) return { ...c, label: contribLabel(c), text: `non valutato: ${why.join('; ')}`, tone: 'na' as const }
    if (!why && other.has(c.source) && Math.abs(c.delta) < 1e-9) return { ...c, label: contribLabel(c), text: other.get(c.source)!, tone: 'na' as const }
    const pct = fmtPct(c.delta)
    const text = `${pct} punteggio ${label}${estimated.has(c.source) ? ' (stima)' : ''}${why ? ' · parte non valutata' : ''}`
    return { ...c, label: contribLabel(c), text, tone: toneOf(pct) }
  })
})
const top = computed(() => contributions.value.slice(0, TOP))
const rest = computed(() => contributions.value.slice(TOP))

const unmodeled = computed(() => {
  const seen = new Set<string>()
  const out: string[] = []
  for (const u of result.value?.score.unmodeled ?? []) {
    const line = `${props.names.source(u.source)} (${u.reason})`
    if (!seen.has(line)) { seen.add(line); out.push(line) }
  }
  return out
})

/** Economia (aiuta a completare la build prima) e nessun effetto in combattimento: non contano tra i «non valutati». */
const economyLines = computed(() => categoryLines(result.value?.score.economy ?? [], props.names.source))
const neutralLines = computed(() => categoryLines(result.value?.score.neutral ?? [], props.names.source))
/** Avvisi: la partita stimata non apre abbastanza Poké Ball o non arriva al livello della build. */

/** Candidati scartati dal piano perché non valutabili: un elemento per sorgente, motivi uniti. */
const excluded = computed(() => {
  const bySource = new Map<string, string[]>()
  for (const u of result.value?.excluded ?? []) {
    const list = bySource.get(u.source) ?? []
    if (!list.includes(u.reason)) list.push(u.reason)
    bySource.set(u.source, list)
  }
  return [...bySource].map(([src, why]) => `${props.names.source(src)} (${why.join('; ')})`)
})

/** Note di stima con la causa reale: l'armatura solo se la sua formula è stimata, le fusioni solo con Unioni. */
const estimateNotes = computed(() => {
  const r = result.value
  if (!r?.score.estimated) return []
  const notes: string[] = []
  if (ARMOR_IS_ESTIMATED) notes.push('Resistenza stimata: la formula dell\'armatura non è ancora verificata nel gioco.')
  if (FUSION_IS_ESTIMATED && r.build.unions.length > 0) notes.push('Danno delle Unioni stimato: la formula delle fusioni non è ancora verificata nel gioco.')
  if (!notes.length) notes.push('Valutazione stimata: alcune formule non sono ancora verificate nel gioco.')
  return notes
})

const altNote = (score: ScoreBreakdown) => {
  const parts = [`${fmtPct(score.total - (result.value?.score.total ?? score.total))} rispetto al piano`]
  const n = new Set(score.unmodeled.map(u => `${u.source}\u0000${u.reason}`)).size
  if (n) parts.push(`${n} ${n === 1 ? 'effetto non valutato' : 'effetti non valutati'}`)
  if (score.estimated || score.estimatedSources.length) parts.push('stima')
  return parts.join(' · ')
}

/** Una voce di un gruppo della fase: il nome e il livello consigliato a fine fase (Nv. 5, ★4, ×2). */
interface PhaseRow { key: string; label: string; badge?: string; tag?: string }
/** Un gruppo della fase (Mosse, Strumenti…): le voci una per riga e le note che lo riguardano. */
interface PhaseGroup { title: string; rows: PhaseRow[]; meta?: string; extra?: { title: string; text: string }; notes: string[] }

/**
 * Fasi della build: per ogni fase le voci divise per tipologia (nomi italiani), dal motore (phases.ts).
 * «La build della fase»: Mosse, Unioni, Strumenti, Reliquie, Benedizioni, Vitamine, una voce per riga, nello stesso
 * ordine in tutte le fasi e col livello consigliato a fine fase, dalla build di quel Pokémon: mosse e vitamine Nv., Unioni ★,
 * strumenti e benedizioni quante copie (le benedizioni: quante se ne prendono in media fino a quella fase).
 * «Durante la fase»: evoluzione ed elementi della mappa.
 */
const phases = computed(() => {
  // Poké Ball da aprire entro la fine di ogni fase: le copie prese fin lì (una per Poké Ball), anche quelle
  // di economia vendute dopo; non quelle aperte nella simulazione
  const got: Record<string, number> = {}
  const r = result.value
  // senza fasi (nessuna stima della partita): la sola build finale come fase finale
  const list: BuildPhase[] = r?.phases?.length ? r.phases : r ? [finalOnly(r.build)] : []
  // elementi delle benedizioni da prendere (altari Unown, Snorlax, Dojo…), per la riga delle fasi
  const from = (r?.blessings?.elements ?? []).filter(e => e.take && e.source !== 'porygon').map(e => BLESSING_ELEMENT_NAME[e.source])
  // ordine stabile delle voci tra le fasi, per tipologia
  const seen = { moves: [] as string[], unions: [] as string[], items: [] as string[], relics: [] as string[], vitamins: [] as string[] }
  const n = names.value
  return list.map((p: BuildPhase, i: number) => {
    for (const [k, c] of Object.entries(p.items)) got[k] = Math.max(got[k] ?? 0, c)
    const balls = Object.values(got).reduce((a, c) => a + Math.max(0, c), 0)
    const prev = i ? list[i - 1]! : null
    const eco = new Set(p.economy)
    const notes = splitPhaseNotes(p.notes.map(withoutLevels))
    const unionKey = (u: [string, string]) => `${u[0]}+${u[1]}`
    const lv = (x: number | undefined) => (x && x > 0 ? `Nv. ${x}` : undefined)
    const moveLevel = new Map(p.moves.map(m => [m.key, m.level]))
    const moves = stableOrder(p.moves.map(m => m.key), seen.moves).map(k => ({ key: k, label: n.move(k), badge: lv(moveLevel.get(k)) }))
    const unions = stableOrder(p.unions.map(unionKey), seen.unions).map(k => ({ key: k, label: n.union(k), badge: `★${p.fusionStars[k] ?? 1}` }))
    const items = stableOrder(Object.keys(p.items).filter(k => p.items[k]! > 0), seen.items).map(k => ({
      key: k, label: n.item(k), badge: `×${p.items[k]}`, tag: eco.has(k) ? 'economia' : undefined,
    }))
    const relics = stableOrder(p.relics, seen.relics).map(k => ({ key: k, label: n.relic(k) }))
    const vitamins = stableOrder(Object.keys(p.vitamins).filter(k => p.vitamins[k]! > 0), seen.vitamins).map(k => ({ key: k, label: n.vitamin(k), badge: lv(p.vitamins[k]) }))
    // benedizioni della fase: nomi in ordine di priorità, dagli elementi da prendere, e quante prenderne fino a fine fase
    // (media attesa dei tratti della build fino a questo); Porygon col guadagno e la perdita
    const bl = p.blessings
    const blessCount = (k: string) => Math.round((r?.build.blessings ?? []).slice(0, i + 1).reduce((a, z) => a + (z.keys[k] ?? 0), 0))
    const blessings = (bl?.keys ?? []).map(k => ({ key: k, label: n.blessing(k), badge: blessCount(k) > 0 ? `×${blessCount(k)}` : undefined }))
    const porygon = bl?.porygon ? `${n.blessing(bl.porygon.gain)}${bl.porygon.losses.length ? ` (accetta: ${bl.porygon.losses.map(n.blessing).join(' o ')})` : ''}` : ''
    const groups: PhaseGroup[] = [
      { title: 'Mosse', rows: moves, notes: notes.moves },
      { title: 'Unioni', rows: unions, notes: notes.unions },
      { title: 'Strumenti', rows: items, notes: notes.items },
      { title: 'Reliquie', rows: relics, notes: [] },
      {
        title: 'Benedizioni', rows: blessings, notes: [],
        meta: bl?.count ? `${bl.count} da prendere${from.length ? ` da: ${from.join(', ')}` : ''}` : undefined,
        extra: porygon ? { title: 'Porygon', text: porygon } : undefined,
      },
      { title: 'Vitamine', rows: vitamins, notes: [] },
    ].filter(g => g.rows.length || g.meta || g.extra || g.notes.length)
    const head = [
      // la forma solo se l'evoluzione non la dice già
      p.monKey !== result.value?.build.monKey && !notes.evolution.some(t => t.startsWith('Forma a fine fase')) ? `Forma: ${n.mon(p.monKey)}` : null,
      balls > 0 ? `${balls} Poké Ball da aprire` : null,
    ].filter((x): x is string => !!x)
    const time = phaseTime(objective.value, p.key, prev ? prev.untilSec : 0, p.untilSec)
    return {
      key: p.key, num: list.length > 1 ? i + 1 : null, label: PHASE_LABEL[p.key], time, head, groups,
      evolution: notes.evolution, map: notes.map, other: notes.other, economy: p.economy.length > 0, balls,
    }
  })
})
/** La build finale come fase (piano senza fasi). */
function finalOnly(b: Build): BuildPhase {
  const fused = new Set(b.unions.flat())
  return {
    key: 'fine', untilSec: 0, level: b.level, monKey: b.monKey,
    moves: b.moves.map(k => ({ key: k, level: fused.has(k) ? 0 : b.moveLevels?.[k] ?? 0 })), unions: b.unions, fusionStars: { ...(b.fusionStars ?? {}) },
    items: b.items, relics: b.relics, vitamins: b.vitamins, economy: [], balls: 0, survives: true, notes: [],
  }
}
/** C'è qualcosa da dire sugli elementi della mappa (consiglio del piano o scelte della build). */
const hasMapAdvice = computed(() => {
  const r = result.value
  return !!r && !!(r.mapAdvice?.choices.length || r.blessings?.elements?.length || r.build.mapPicks?.length)
})
/** Minuti e secondi dall'inizio della partita (m:ss). */
const clock = (sec: number) => { const t = Math.max(0, Math.round(sec)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}` }
/**
 * Tempo consigliato della fase per il record della modalità (stima del piano, orologio della partita): Speedrun
 * entro i tempi della corsa; KO restando in ogni zona fino allo sciame finale e al guardiano; Sopravvivenza le fasi
 * a tempo e poi il più a lungo possibile.
 */
function phaseTime(obj: Objective, key: BuildPhase['key'], from: number, until: number): string {
  if (!(until > 0)) return ''
  if (obj === 'speed') return key === 'fine' ? `Tempo consigliato: santuario entro ${clock(until)}` : `Tempo consigliato: guardiano della zona entro ${clock(until)}`
  if (key === 'fine') return obj === 'survival' ? `Tempo consigliato: da ${clock(from)} in poi, il più a lungo possibile` : `Tempo consigliato: da ${clock(from)}, zona 3, santuario e Prórroga`
  return obj === 'survival' ? `Tempo consigliato: fino a ${clock(until)}` : `Tempo consigliato: fino a ${clock(until)} (resta nella zona fino allo sciame finale, poi il guardiano)`
}
/** Poké Ball consigliate per tutta la partita: quelle della fase finale, o le copie della build senza fasi. */
const ballsToOpen = computed(() => {
  const r = result.value
  if (!r) return undefined
  return phases.value.at(-1)?.balls ?? Object.values(r.build.items).reduce((a, n) => a + Math.max(0, n), 0)
})
const names = computed(() => props.names)
const statsModal = ref<InstanceType<typeof Modal> | null>(null)
const phaseHelp = ref<InstanceType<typeof Modal> | null>(null)

const summary = (b: Build) => {
  const parts = [b.moves.map(props.names.move).join(', ')]
  if (b.unions.length) parts.push(b.unions.map(u => props.names.union(`${u[0]}+${u[1]}`)).join(', '))
  const items = Object.entries(b.items).filter(([, n]) => n > 0).map(([k, n]) => `${props.names.item(k)} ×${n}`)
  if (items.length) parts.push(items.join(', '))
  if (b.relics.length) parts.push(b.relics.map(props.names.relic).join(', '))
  return parts.join(' · ')
}
</script>

<template>
  <div class="screen-stack plan">
    <Panel v-if="!result" title="Nessun piano">
      <p>Scegli un Pokémon e una modalità, poi premi «Calcola la build migliore».</p>
      <PillButton color="primary" @click="store.go('pickMon')">Scegli il Pokémon</PillButton>
    </Panel>
    <template v-else>
      <PillButton color="quiet" class="plan__back" @click="store.back()">Indietro</PillButton>
      <section class="panel readout" aria-label="Riepilogo del piano">
        <h2 class="panel__title readout__title">
          {{ names.mon(result.build.monKey) }} <span class="readout__mode">{{ OBJECTIVE_LABEL[objective] }}</span>
          <button type="button" class="icon-btn readout__stats" aria-label="Statistiche" title="Statistiche" @click="statsModal?.open()">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
              <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" />
            </svg>
          </button>
        </h2>
        <ul class="plan-context tag-list">
          <li class="tag">{{ result.build.map ? `Mappa: ${names.map(result.build.map)}` : 'Nessuna mappa (nemico neutro)' }}</li>
          <li class="tag">Difficoltà: {{ names.difficulty(result.build.difficulty ?? 0) }}</li>
          <li class="tag">Fine partita, Laboratorio al massimo</li>
        </ul>
        <ScoreBars :axes="result.score.axes" :objective="objective" />
        <p v-for="n in estimateNotes" :key="n" class="note">{{ n }}</p>
        <div class="actions">
          <GameCode :build="result.build" :data="store.data" :ids="gameIds" :names="names" :mode="OBJECTIVE_LABEL[objective]" />
          <OverlayButton :build="result.build" :phases="overlayPhaseList" :names="names" :mode="OBJECTIVE_LABEL[objective]" />
        </div>
      </section>

      <Modal ref="statsModal" title="Statistiche">
        <StatSheet :build="result.build" :data="store.data" :objective="objective" :axes="result.score.axes" :balls="ballsToOpen" />
      </Modal>

      <Panel v-if="phases.length" title="Fasi della partita" class="phases">
        <div class="phases__top">
          <button type="button" class="icon-btn phases__help" aria-label="Che cosa sono le fasi" title="Che cosa sono le fasi" @click="phaseHelp?.open()">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
              <circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2.2" />
              <path d="M9.2 9.3a2.9 2.9 0 1 1 4.2 2.6c-.9.5-1.4 1.1-1.4 2.1v.6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" />
              <circle cx="12" cy="17.6" r="1.3" fill="currentColor" />
            </svg>
          </button>
        </div>
        <Modal ref="phaseHelp" title="Che cosa sono le fasi">
          <p v-for="line in PHASE_HELP" :key="line">{{ line }}</p>
          <p v-if="objective === 'speed'">{{ PHASE_HELP_SPEED }}</p>
        </Modal>
        <section v-for="ph in phases" :key="ph.key" class="build-section phase">
          <header class="phase__head">
            <h3 class="phase__title">
              <span v-if="ph.num" class="phase__num" aria-hidden="true">{{ ph.num }}</span>
              <span class="tag phase__label">{{ ph.label }}</span>
              <span v-if="ph.economy" class="tag">economia</span>
            </h3>
            <p v-if="ph.time" class="phase-time">{{ ph.time }}</p>
            <ul v-if="ph.head.length" class="phase__facts">
              <li v-for="h in ph.head" :key="h">{{ h }}</li>
            </ul>
            <p v-for="t in ph.other" :key="t" class="hint phase__note">{{ t }}</p>
          </header>

          <h4 class="phase__sub">La build della fase</h4>
          <ul class="phase-grid">
            <li v-for="g in ph.groups" :key="g.title" class="info-card phase-card">
              <div class="phase-card__head">
                <span class="info-card__name">{{ g.title }}</span>
                <span v-if="g.rows.length && !g.meta" class="phase-card__n">{{ g.rows.length }}</span>
              </div>
              <p v-if="g.meta" class="phase-card__meta">{{ g.meta }}</p>
              <ul v-if="g.rows.length" class="phase-list">
                <li v-for="row in g.rows" :key="row.key" class="phase-row">
                  <span class="phase-row__name">{{ row.label }}</span>
                  <span v-if="row.tag" class="phase-row__tag">{{ row.tag }}</span>
                  <span v-if="row.badge" class="phase-row__badge">{{ row.badge }}</span>
                </li>
              </ul>
              <p v-if="g.extra" class="phase-card__extra"><strong>{{ g.extra.title }}:</strong> {{ g.extra.text }}</p>
              <p v-for="t in g.notes" :key="t" class="phase-card__note">{{ t }}</p>
            </li>
          </ul>

          <template v-if="ph.evolution.length || ph.map.length">
            <h4 class="phase__sub">Durante la fase</h4>
            <ul class="phase-grid phase-grid--flow">
              <li v-if="ph.evolution.length" class="info-card phase-card">
                <div class="phase-card__head"><span class="info-card__name">Evoluzione</span></div>
                <ul class="phase-list">
                  <li v-for="t in ph.evolution" :key="t" class="phase-row"><span class="phase-row__name phase-row__name--plain">{{ t }}</span></li>
                </ul>
              </li>
              <li v-if="ph.map.length" class="info-card phase-card phase-card--map">
                <div class="phase-card__head">
                  <span class="info-card__name">Elementi della mappa</span>
                  <span class="phase-card__n">{{ ph.map.length }}</span>
                </div>
                <dl class="phase-map">
                  <div v-for="m in ph.map" :key="m.name" class="phase-map__row">
                    <dt>{{ m.name }}</dt>
                    <dd>{{ m.action }}</dd>
                  </div>
                </dl>
              </li>
            </ul>
          </template>
        </section>
      </Panel>

      <Panel v-if="hasMapAdvice" title="Cosa prendere in mappa" class="map-take">
        <MapTake :build="result.build" :names="names" :blessings="result.blessings ?? null" :map-advice="result.mapAdvice ?? null" />
      </Panel>

      <details class="panel plan-order">
        <summary>In che ordine prenderla <span class="summary__count">({{ result.steps.length }} passi)</span></summary>
        <ol class="plan-steps">
          <li v-for="st in result.steps" :key="`${st.kind}:${st.key}`" class="plan-step">
            <span class="plan-step__label">{{ st.order }}. {{ names.step(st) }}</span>
            <span class="plan-step__why">{{ withoutLevels(st.why) }}</span>
          </li>
        </ol>
      </details>


      <details class="panel contributions">
        <summary>Cosa pesa nel punteggio</summary>
        <div class="top-contributions">
          <Contribution v-for="c in top" :key="c.source" :label="c.label" :delta="c.delta" :text="c.text" :tone="c.tone" />
        </div>
        <details v-if="rest.length" class="more">
          <summary>Tutti i contributi <span class="summary__count">({{ contributions.length }})</span></summary>
          <div class="contrib-list">
            <Contribution v-for="c in rest" :key="c.source" :label="c.label" :delta="c.delta" :text="c.text" :tone="c.tone" />
          </div>
        </details>
      </details>

      <details v-if="unmodeled.length" class="panel unmodeled">
        <summary><span class="warn-icon" aria-hidden="true">⚠</span>Effetti non valutati <span class="summary__count">({{ unmodeled.length }})</span></summary>
        <p class="hint">Il calcolo non li conosce: sono fuori dal punteggio, ma non valgono zero.</p>
        <ul class="warn-list">
          <li v-for="line in unmodeled" :key="line">{{ line }}</li>
        </ul>
      </details>


      <details v-if="economyLines.length || neutralLines.length" class="panel other-effects">
        <summary>Altri effetti</summary>
        <section v-if="economyLines.length" class="build-section">
          <h3 class="build-section__title">Economia: aiuta a completare la build prima</h3>
          <ul class="tag-list"><li v-for="line in economyLines" :key="line" class="tag">{{ line }}</li></ul>
        </section>
        <section v-if="neutralLines.length" class="build-section">
          <h3 class="build-section__title">Nessun effetto in combattimento</h3>
          <ul class="tag-list"><li v-for="line in neutralLines" :key="line" class="tag">{{ line }}</li></ul>
        </section>
        <p class="hint">Sono fuori dal punteggio ma non tra i non valutati: l'economia entra nella stima di Poké Ball e livello nelle statistiche.</p>
      </details>

      <details v-if="excluded.length" class="panel excluded">
        <summary><span class="warn-icon" aria-hidden="true">⚠</span>Esclusi perché non valutabili <span class="summary__count">({{ excluded.length }})</span></summary>
        <p class="hint">Il calcolo non sa quanto valgono e li ha lasciati fuori: potrebbero servire, valutali tu.</p>
        <ul class="warn-list">
          <li v-for="line in excluded" :key="line">{{ line }}</li>
        </ul>
      </details>

      <details v-if="result.alternatives.length" class="alternatives panel">
        <summary>Alternative <span class="summary__count">({{ result.alternatives.length }})</span></summary>
        <ul class="alt-list">
          <li v-for="(a, i) in result.alternatives" :key="i">
            <span>{{ summary(a.build) }}</span>
            <span class="alt-list__score">{{ altNote(a.score) }}</span>
          </li>
        </ul>
      </details>
    </template>
  </div>
</template>
