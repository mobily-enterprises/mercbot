<script setup>
import { computed, useId } from "vue";
import { useTheme } from "vuetify";
import { COLOUR_NAMES, namedColour } from "./appColours.js";
import { ICON_PATHS } from "./appRuntime.js";

// A colour field (D-334) as a form and the record dialog draw it: the palette's named colours as a row of swatches, each
// its colour's Material 3 tonal pair (appColours.js), as an avatar or a chip in that colour is filled. The one chosen is
// ringed and ticked, so it isn't told by colour alone; tapping it again clears the field unless it is required. Each
// swatch says its colour's name to a screen reader. Grey once: "gray" is the same colour by its other name.
const props = defineProps({
  modelValue: { type: String, default: null },
  label: { type: String, required: true },
  errorMessages: { type: String, default: "" },
  required: { type: Boolean, default: false },
  readonly: { type: Boolean, default: false }
});
const emit = defineEmits(["update:modelValue"]);
const theme = useTheme();
const labelId = useId();
const chosen = computed(() => (props.modelValue === "gray" ? "grey" : props.modelValue));
const swatches = computed(() => COLOUR_NAMES.filter((name) => name !== "gray").map((name) => {
  const colour = namedColour(name, theme.current.value.dark);
  return { name, words: name.charAt(0).toUpperCase() + name.slice(1), style: { background: colour.container, color: colour.on } };
}));
const pick = (name) => {
  if (props.readonly) return;
  emit("update:modelValue", name === chosen.value && !props.required ? null : name);
};
</script>

<template>
  <div class="app-colour-field">
    <div :id="labelId" class="app-colour-field__label">{{ label }}</div>
    <div role="radiogroup" :aria-labelledby="labelId" class="app-colour-field__swatches">
      <button
        v-for="swatch in swatches"
        :key="swatch.name"
        type="button"
        role="radio"
        :aria-checked="chosen === swatch.name"
        :aria-label="swatch.words"
        :aria-readonly="readonly || undefined"
        class="app-colour-field__swatch"
        :class="{ 'app-colour-field__swatch--on': chosen === swatch.name }"
        :style="swatch.style"
        @click="pick(swatch.name)"
      >
        <v-icon v-if="chosen === swatch.name" :icon="ICON_PATHS.check" size="20" aria-hidden="true" />
      </button>
    </div>
    <div v-if="errorMessages" class="app-colour-field__problem" role="alert">{{ errorMessages }}</div>
  </div>
</template>

<style scoped>
.app-colour-field {
  margin-bottom: 16px;
}
/* The field's label: body-small in on-surface-variant, as an outlined field's floating label reads. */
.app-colour-field__label {
  margin-bottom: 8px;
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-on-surface-variant));
}
.app-colour-field__swatches {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
/* A colour to choose: a 40px circle of it, its tick in the colour's own words colour, as a tile's colours are chosen. */
.app-colour-field__swatch {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 50%;
  cursor: pointer;
}
.app-colour-field__swatch--on {
  outline: 2px solid rgb(var(--v-theme-on-surface));
  outline-offset: 2px;
}
.app-colour-field__swatch:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}
/* What is wrong with it, under the swatches, in the error colour, as a field's message line. */
.app-colour-field__problem {
  margin-top: 4px;
  font-size: 12px;
  line-height: 16px;
  color: rgb(var(--v-theme-error));
}
</style>
