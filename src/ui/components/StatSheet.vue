<script setup lang="ts">
import { computed } from 'vue'
import { economyRows } from '../../engine/economy'
import { buildStats } from '../../engine/objectives'
import type { ScoreBreakdown } from '../../engine/objectives'
import type { Build, GameData, Objective } from '../../engine/types'
import { formatIt } from '../format'

const props = defineProps<{
  build: Build; data: GameData; objective: Objective; axes: ScoreBreakdown['axes']
  /** Simulazione delle ondate (assente senza mappa). */
  run?: Pick<ScoreBreakdown, 'kos' | 'survivedSec' | 'completed' | 'runSec' | 'econ' | 'speed'>
}>()

const n0 = (x: number) => Math.round(x).toLocaleString('it-IT')
const pct = (x: number) => `${formatIt(x * 100, 0)}%`
const times = (x: number) => `×${formatIt(x, 2)}`
const mmss = (s: number) => { const t = Math.round(s); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}` }

/** Le righe della scheda: stime del motore e statistiche finali della build. */
const rows = computed(() => {
  const s = buildStats(props.build, props.data, props.objective)
  const out: { group: string; items: { label: string; value: string }[] }[] = [
    { group: 'Stime del motore', items: [
      { label: 'Danni al secondo sui boss', value: n0(props.axes.dps) },
      { label: 'Resistenza (PS effettivi)', value: n0(props.axes.ehp) },
      { label: 'Danno alle ondate (DPS × area)', value: n0(props.axes.clear) },
    ] },
  ]
  const run = props.run
  const min = (sec: number) => `${formatIt(sec / 60, 1)} min`
  if (run?.kos !== undefined && run.survivedSec !== undefined) {
    if (props.objective === 'survival') {
      // modalità senza fine: si gioca finché si sopravvive, nessuna partita da completare
      out[0]!.items.push({ label: 'Tempo di sopravvivenza (senza fine)', value: `${run.completed ? 'oltre ' : ''}${min(run.survivedSec)}` })
    } else {
      out[0]!.items.push({ label: 'KO stimati', value: n0(run.kos) })
      if (props.objective === 'speed' && run.runSec !== undefined) {
        const sp = run.speed
        out[0]!.items.push({ label: sp ? 'Durata della corsa (farm, tragitti e lotte)' : 'Durata della corsa (lotte con i boss)', value: min(run.runSec) })
        // quando svegliare ogni guardiano (secondi di zona) e quanto dura la lotta
        if (sp) out[0]!.items.push({ label: 'Guardiani: risveglio · lotta', value: sp.zones.map((z, i) => `Zona ${i + 1}: ${mmss(z.wakeSec)} · ${Math.round(z.fightSec)} s`).join(', ') })
      }
      out[0]!.items.push(
        { label: 'Tempo di sopravvivenza', value: min(run.survivedSec) },
        { label: 'Partita completata', value: run.completed ? 'Sì' : 'No' },
      )
    }
  }
  // economia della partita classica (stima): Poké Ball aperte e livello raggiunto
  if (run?.econ) out[0]!.items.push(...economyRows(run.econ))
  if (s) {
    out.push({ group: 'Attacco', items: [
      { label: 'Danno', value: times(s.damage) },
      { label: 'Velocità d\'attacco', value: times(s.attackSpeed) },
      { label: 'Brutto colpo', value: `${pct(s.critChance)} · danno ${times(s.critDamage)}` },
      { label: 'Proiettili in più', value: formatIt(s.projectiles, 1, true) },
      { label: 'Area', value: times(s.area) },
    ] })
    out.push({ group: 'Difesa', items: [
      { label: 'PS massimi', value: n0(s.maxHp) },
      { label: 'Armatura', value: formatIt(s.armor, 1) },
      { label: 'Elusione', value: pct(s.evasion) },
      { label: 'Rigenerazione', value: `${formatIt(s.regen, 2)} PS/s` },
      { label: 'Rubavita', value: pct(s.lifesteal) },
    ] })
  }
  const copies = Object.values(props.build.items).reduce((a, b) => a + b, 0)
  out.push({ group: 'Composizione', items: [
    { label: 'Mosse', value: String(props.build.moves.length) },
    { label: 'Unioni', value: String(props.build.unions.length) },
    { label: 'Strumenti', value: `${Object.keys(props.build.items).length} (${copies} copie)` },
    { label: 'Reliquie', value: String(props.build.relics.length) },
  ] })
  return out
})
</script>

<template>
  <div class="stat-sheet">
    <section v-for="g in rows" :key="g.group" class="stat-sheet__group">
      <h3 class="build-section__title">{{ g.group }}</h3>
      <dl class="kv">
        <div v-for="r in g.items" :key="r.label" class="kv__row"><dt>{{ r.label }}</dt><dd>{{ r.value }}</dd></div>
      </dl>
    </section>
    <p class="hint">Valori stimati dal motore per la build completa a fine partita; gli effetti «non valutati» non sono inclusi.</p>
  </div>
</template>
