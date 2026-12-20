<script setup>
import { computed } from "vue";
import { connectingWords } from "./appsCatalogue.js";

// The line every way of connecting an account shows before it starts (D-111): the Add account step (Connect apps, and a
// bot's card through the connect explainer) and an app's credentials form. The account is the home's: everyone in it,
// named, and their bots will use it, so a private account belongs in a home of the person's own.
const props = defineProps({
  plugin: { type: Object, required: true },
  homeName: { type: String, default: "this home" }
});
const words = computed(() => connectingWords(props.plugin, props.homeName));
</script>

<template>
  <p class="mb-connect-shared">{{ words }}</p>
</template>

<style scoped>
.mb-connect-shared {
  margin: 0;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface));
}
</style>
