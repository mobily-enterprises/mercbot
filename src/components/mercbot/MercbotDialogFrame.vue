<script setup>
import { computed, ref, useId, watch } from "vue";
import { useDisplay } from "vuetify";
import { useReturnFocus } from "./useReturnFocus.js";

// JSKIT's Dialog role (shell-web's UI kit) in Mercbot's shared dialog frame (docs/ui-style.md, section 6, the `.mb-ctemp`
// CSS): a head with the title, which names the dialog (Vuetify's own, role="dialog"), and its close (first on a phone, which it fills, last
// otherwise), the body, and a foot with the actions, the main one last. Escape, a click outside and the close ask the
// view to close it (`close`); the view decides, and as it closes the frame gives focus back to what opened it
// (useReturnFocus.js). The body and actions are made afresh each time it opens, so a field's autofocus takes the focus.
// Mercbot's own short dialogs take it too: `width` is the frame's width on a computer (420px, the narrowest, up to 760),
// `frame` the attributes of the frame itself (a class or a test id its view finds it by), and `form` a class that makes
// the body and the foot one form, whose submit (Enter in a field, or a submit button in the foot) is `submit`.
const props = defineProps({
  open: { type: Boolean, required: true },
  title: { type: String, required: true },
  width: { type: Number, default: 420 },
  frame: { type: Object, default: () => ({}) },
  form: { type: String, default: "" }
});
// `after-leave`: it has finished closing, so a view may let go of what its body showed.
const emit = defineEmits(["close", "submit", "after-leave"]);
useReturnFocus(() => props.open);
// A phone, by usePhone.js's rule, read here rather than through it: the frame is in every page's first load (JSKIT's
// own dialogs use it), which takes no module it can do without (firstLoadImports.vitest.js).
const display = useDisplay();
const phone = computed(() => display.width.value < 600);
const titleId = useId();
const shown = ref(props.open);
watch(() => props.open, (open) => {
  if (open) shown.value = true;
});
const frameWidth = computed(() => (phone.value ? undefined : { width: `min(${props.width}px, calc(100vw - 48px))` }));
</script>

<template>
  <v-dialog
    :model-value="open"
    width="auto"
    :fullscreen="phone"
    @update:model-value="(value) => value || emit('close')"
    :aria-labelledby="titleId"
    @after-leave="shown = false; emit('after-leave')"
  >
    <div v-bind="frame" class="mb-ctemp mb-dialog-frame" :class="{ 'mb-ctemp--phone': phone }" :style="frameWidth">
      <div class="mb-ctemp__head">
        <button v-if="phone" type="button" class="mb-ctemp__close" aria-label="Close" @click="emit('close')">
          <v-icon icon="$close" size="18" />
        </button>
        <h2 :id="titleId" class="mb-ctemp__title">{{ title }}</h2>
        <button v-if="!phone" type="button" class="mb-ctemp__close" aria-label="Close" @click="emit('close')">
          <v-icon icon="$close" size="14" />
        </button>
      </div>
      <template v-if="shown">
        <form v-if="form" :class="['mb-dialog-frame__form', form]" @submit.prevent="emit('submit')">
          <div class="mb-ctemp__body mb-ctemp__scroll"><slot /></div>
          <div v-if="$slots.actions" class="mb-ctemp__foot"><slot name="actions" /></div>
        </form>
        <template v-else>
          <div class="mb-ctemp__body mb-ctemp__scroll"><slot /></div>
          <div v-if="$slots.actions" class="mb-ctemp__foot"><slot name="actions" /></div>
        </template>
      </template>
    </div>
  </v-dialog>
</template>

<style scoped src="./MercbotChangeTemplateDialog.css"></style>
<style scoped>
/* A short dialog: as tall as its body, at its width (the frame's narrowest unless the view asks for more); on a phone
   the frame fills the screen. */
.mb-dialog-frame:not(.mb-ctemp--phone) {
  height: auto;
}

/* A form holding the body and the foot: the body scrolls between the head and the foot, as without one. */
.mb-dialog-frame__form {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}
</style>
