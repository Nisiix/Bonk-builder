<script setup lang="ts">
defineProps<{ color: 'red' | 'green' | 'purple' | 'yellow'; icon?: string; sub?: string; disabled?: boolean }>()
defineEmits<{ click: [e: MouseEvent] }>()
</script>

<template>
  <button
    type="button" class="pill-btn" :class="`pill-btn--${color}`" :disabled="disabled"
    @click="$emit('click', $event)"
  >
    <span v-if="icon" class="pill-btn__icon" aria-hidden="true">{{ icon }}</span>
    <span class="pill-btn__label">
      <span><slot /></span>
      <span v-if="sub" class="pill-btn__sub">{{ sub }}</span>
    </span>
  </button>
</template>
