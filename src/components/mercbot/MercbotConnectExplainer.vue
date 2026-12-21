<script setup>
import MercbotAddAccount from "./MercbotAddAccount.vue";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotPluginLogo from "./MercbotPluginLogo.vue";

// Before signing in from a chat card: what connecting means (what asks first is what approvals decide, approvals.js:
// changes that can be undone go ahead, what reaches other people or can't be undone waits for a yes), then the same Add
// account step as Connect apps (D-110), which says who uses the account (everyone in the home and their bots, D-111),
// what opens next, and signs it in. Its heading names the dialog: Mercbot's dialog frame (docs/ui-style.md, section 6),
// which gives the focus back as it closes.
const props = defineProps({
  plugin: { type: Object, default: null },
  botName: { type: String, default: "your bot" },
  homeName: { type: String, default: "this home" },
  // While the account is added (the step's Add pending), and why it was refused, said in the step, or "".
  busy: { type: Boolean, default: false },
  problem: { type: String, default: "" }
});
const open = defineModel({ type: Boolean, default: false });
const emit = defineEmits(["continue"]);
const add = (choice) => emit("continue", { plugin: props.plugin, ...choice });
</script>

<template>
  <MercbotDialogFrame :open="open && Boolean(plugin)" :title="plugin ? `Connect ${plugin.name} to Mercbot` : ''" @close="open = false">
    <div v-if="plugin" class="mb-explainer">
      <MercbotPluginLogo :plugin="plugin" :size="56" />
      <p class="mb-explainer__subtitle">So {{ botName }} can work in {{ plugin.name }} for you.</p>
      <ul class="mb-explainer__points">
        <li><v-icon icon="$check" size="16" />Changes you can undo go ahead; anything that reaches other people or can't be undone waits for a yes on its card, unless you asked for exactly that.</li>
        <li><v-icon icon="$check" size="16" />{{ plugin.name }} handles the login on its own page, so {{ botName }} only gets a key, not your password.</li>
        <li><v-icon icon="$check" size="16" />Changed your mind? Remove the account in Connect accounts, with the bin on its line.</li>
      </ul>
      <MercbotAddAccount
        :key="plugin.id"
        class="mb-explainer__add"
        :plugin="plugin"
        :home-name="homeName"
        :busy="busy"
        :problem="problem"
        @add="add"
        @cancel="open = false"
      />
    </div>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-explainer {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding-top: 12px;
  text-align: center;
}

.mb-explainer__subtitle {
  margin: 12px 0 24px;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-explainer__points {
  display: flex;
  flex-direction: column;
  gap: 14px;
  width: 100%;
  margin: 0;
  padding: 16px;
  border-radius: 12px;
  background: rgb(var(--v-theme-surface-container-high));
  list-style: none;
  font-size: 13px;
  line-height: 18px;
  text-align: left;
}

.mb-explainer__points li {
  display: flex;
  gap: 10px;
}

.mb-explainer__add {
  width: 100%;
  margin-top: 16px;
  padding: 0;
}
</style>
