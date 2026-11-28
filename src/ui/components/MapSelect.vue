<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import type { MapDef } from '../../engine/types'
import { mapImage } from '../mapImages'
import type { Names } from '../names'
import { TYPE_COLORS } from '../palette'
import TypeChip from './TypeChip.vue'

/**
 * Tendina per scegliere la mappa: anteprima del gioco, nome e tipi. Con `allowNone` c'è anche
 * "Nessuna mappa" (valore null). Tastiera: frecce, Home/Fine, Invio o Spazio per scegliere, Esc per chiudere.
 */
const props = defineProps<{ modelValue: string | null; maps: MapDef[]; names: Names; allowNone?: boolean; label?: string }>()
const emit = defineEmits<{ 'update:modelValue': [value: string | null] }>()

interface Opt { key: string | null; name: string; map?: MapDef }
const NONE_DESC = "Nemico neutro: non conta l'efficacia dei tipi."
const options = computed<Opt[]>(() => [
  ...props.maps.map(m => ({ key: m.key, name: props.names.map(m.key), map: m })),
  ...(props.allowNone ? [{ key: null, name: 'Nessuna mappa' }] : []),
])
const current = computed(() => options.value.find(o => o.key === props.modelValue) ?? options.value[0])

const open = ref(false)
const active = ref(0)
const root = ref<HTMLElement | null>(null)
const list = ref<HTMLElement | null>(null)
const uid = `map-select-${Math.random().toString(36).slice(2, 8)}`
const optId = (i: number) => `${uid}-opt-${i}`

const thumbStyle = (m?: MapDef) => {
  const t = m?.types ?? []
  const a = t[0] ? TYPE_COLORS[t[0]].fill : '#3a4170'
  const b = t[1] ? TYPE_COLORS[t[1]].fill : '#1b2140'
  return { background: `linear-gradient(135deg, ${a}, ${b})` }
}

async function show() {
  open.value = true
  active.value = Math.max(0, options.value.indexOf(current.value!))
  await nextTick()
  list.value?.focus()
  list.value?.querySelector(`#${optId(active.value)}`)?.scrollIntoView?.({ block: 'nearest' })
}
function close(refocus = true) {
  open.value = false
  if (refocus) root.value?.querySelector<HTMLButtonElement>('.map-select__button')?.focus()
}
function pick(i: number) {
  const o = options.value[i]
  if (o) emit('update:modelValue', o.key)
  close()
}
function move(to: number) {
  active.value = Math.min(options.value.length - 1, Math.max(0, to))
  list.value?.querySelector(`#${optId(active.value)}`)?.scrollIntoView?.({ block: 'nearest' })
}
function onListKey(e: KeyboardEvent) {
  const keys: Record<string, () => void> = {
    ArrowDown: () => move(active.value + 1),
    ArrowUp: () => move(active.value - 1),
    Home: () => move(0),
    End: () => move(options.value.length - 1),
    Enter: () => pick(active.value),
    ' ': () => pick(active.value),
    Escape: () => close(),
    Tab: () => close(false),
  }
  const f = keys[e.key]
  if (!f) return
  if (e.key !== 'Tab') e.preventDefault()
  f()
}
function onButtonKey(e: KeyboardEvent) {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); void show() }
}
const onDocClick = (e: MouseEvent) => { if (open.value && root.value && !root.value.contains(e.target as Node)) close(false) }
onMounted(() => document.addEventListener('mousedown', onDocClick))
onBeforeUnmount(() => document.removeEventListener('mousedown', onDocClick))
</script>

<template>
  <div ref="root" class="map-select" :class="{ 'map-select--open': open }">
    <button
      type="button" class="map-select__button" aria-haspopup="listbox" :aria-expanded="open"
      :aria-label="`${label ?? 'Mappa'}: ${current?.name ?? ''}`" @click="open ? close() : show()" @keydown="onButtonKey"
    >
      <span class="map-select__thumb" :style="thumbStyle(current?.map)">
        <img v-if="current?.key && mapImage(current.key)" :src="mapImage(current.key)" alt="" />
      </span>
      <span class="map-select__text">
        <span class="map-select__name">{{ current?.name }}</span>
        <span v-if="current?.map" class="map-select__types"><TypeChip v-for="t in current.map.types" :key="t" :type="t" /></span>
        <span v-else class="map-select__desc">{{ NONE_DESC }}</span>
      </span>
      <span class="map-select__caret" aria-hidden="true">▾</span>
    </button>
    <ul
      v-show="open" ref="list" class="map-select__list" role="listbox" tabindex="-1" :aria-label="label ?? 'Mappa'"
      :aria-activedescendant="open ? optId(active) : undefined" @keydown="onListKey"
    >
      <li
        v-for="(o, i) in options" :id="optId(i)" :key="o.key ?? '-'" role="option" class="map-select__option"
        :class="{ 'map-select__option--active': i === active }" :aria-selected="o.key === current?.key"
        @click="pick(i)" @mousemove="active = i"
      >
        <span class="map-select__thumb" :style="thumbStyle(o.map)">
          <img v-if="o.key && mapImage(o.key)" :src="mapImage(o.key)" alt="" loading="lazy" />
        </span>
        <span class="map-select__text">
          <span class="map-select__name">{{ o.key === current?.key ? '✓ ' : '' }}{{ o.name }}</span>
          <span v-if="o.map" class="map-select__types"><TypeChip v-for="t in o.map.types" :key="t" :type="t" /></span>
          <span v-else class="map-select__desc">{{ NONE_DESC }}</span>
        </span>
      </li>
    </ul>
  </div>
</template>
