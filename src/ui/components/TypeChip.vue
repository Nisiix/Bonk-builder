<script setup lang="ts">
import { computed } from 'vue'
import type { PkType } from '../../engine/types'
import { TYPE_COLORS } from '../palette'
import { TYPE_NAMES_IT } from '../typeNames'

const props = defineProps<{ type: PkType }>()
const style = computed(() => ({ background: TYPE_COLORS[props.type].fill, color: TYPE_COLORS[props.type].text }))
</script>

<template>
  <span class="type-chip" :style="style">{{ TYPE_NAMES_IT[type] }}</span>
</template>
