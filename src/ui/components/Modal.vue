<script setup lang="ts">
import { ref } from 'vue'
import PillButton from './PillButton.vue'

/**
 * Finestra sopra la pagina (dialog nativo, nel body: fuori dagli stili del riquadro da cui si apre).
 * Si chiude con «Chiudi», Esc o un clic sullo sfondo. `open()` e `close()` dall'esterno con un ref.
 */
defineProps<{ title: string }>()
const emit = defineEmits<{ open: [] }>()
const id = `modal-${Math.random().toString(36).slice(2, 9)}`
const dialog = ref<HTMLDialogElement | null>(null)

function open() {
  const d = dialog.value
  if (!d) return
  if (typeof d.showModal === 'function') d.showModal()
  else d.setAttribute('open', '')
  emit('open')
}
function close() {
  const d = dialog.value
  if (!d) return
  if (typeof d.close === 'function') d.close()
  else d.removeAttribute('open')
}
const onBackdrop = (e: MouseEvent) => { if (e.target === dialog.value) close() }
defineExpose({ open, close })
</script>

<template>
  <Teleport to="body">
    <dialog ref="dialog" class="modal" :aria-labelledby="id" @click="onBackdrop">
      <div class="modal__body">
        <h2 :id="id" class="panel__title modal__title" tabindex="-1" autofocus>{{ title }}</h2>
        <slot />
        <div class="actions modal__actions">
          <slot name="actions" />
          <PillButton color="quiet" @click="close">Chiudi</PillButton>
          <slot name="status" />
        </div>
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
.modal {
  width: min(560px, calc(100vw - 32px)); max-height: calc(100dvh - 32px); padding: 0;
  border: 2px solid var(--line); border-radius: var(--r-panel); background: var(--surface); color: var(--ink);
  box-shadow: var(--shadow-lift);
}
.modal::backdrop { background: rgba(20, 40, 36, .55); }
.modal__body { display: grid; gap: 14px; padding: 18px 18px 20px; }
.modal__actions { align-items: center; }
.modal__title:focus { outline: none; }
</style>
