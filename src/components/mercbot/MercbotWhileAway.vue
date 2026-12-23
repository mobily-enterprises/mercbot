<script setup>
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotPill from "./MercbotPill.vue";
import MercbotSceneThumb from "./MercbotSceneThumb.vue";

// While you were away (amazing mode, D-322; P21, J15): the card that opens Mercbot's own chat after 8 hours or more
// away (useWhileAway.js), on the shared dialog frame, so it's a card in the chat under Mercbot's welcome back. A row per
// room by need, its picture with its mark and one line, each going there (`go`, which flies there as any room opened);
// "and n quieter rooms" opens Go to a room (`more`); the accounts to sign in to again open their app in Connect accounts
// (`account`); app updates open the apps (`apps`); a failed routine goes to its chat, or Recurring tasks for an app's job
// (`routine`); Mark all seen (`all-seen`) clears every room's marks. What it holds is whileAway.js's summary.
defineProps({
  open: { type: Boolean, required: true },
  summary: { type: Object, required: true }
});
const emit = defineEmits(["close", "go", "more", "account", "apps", "routine", "all-seen"]);
</script>

<template>
  <MercbotDialogFrame :open="open" title="While you were away" :intro="summary.line" :width="520" :frame="{ class: 'mb-away' }" @close="emit('close')">
    <ul class="mb-away__list">
      <li v-for="row in summary.rooms" :key="row.chatId">
        <button type="button" class="mb-away__row" @click="emit('go', row.chatId)">
          <span :class="['mb-away__thumb', row.mark && `mb-away__thumb--${row.mark}`]">
            <MercbotSceneThumb :title="row.title" :scene="row.scene" />
            <v-icon v-if="row.mark === 'card'" class="mb-away__hand" icon="$adsClick" size="14" aria-hidden="true" />
          </span>
          <span class="mb-away__text">
            <span class="mb-away__name">{{ row.title }}</span>
            <span class="mb-away__line">{{ row.line }}</span>
          </span>
        </button>
      </li>
      <li v-if="summary.quieter">
        <button type="button" class="mb-away__row mb-away__row--more" @click="emit('more')">and {{ summary.quieter }} quieter room{{ summary.quieter === 1 ? "" : "s" }}</button>
      </li>
      <li v-for="account in summary.accounts" :key="`account:${account.id}`">
        <button type="button" class="mb-away__row mb-away__row--note" @click="emit('account', account.pluginId)">
          <v-icon icon="$accountBox" size="20" aria-hidden="true" /><span class="mb-away__line">{{ account.line }}</span>
        </button>
      </li>
      <li v-for="update in summary.updates" :key="`app:${update.slug}`">
        <button type="button" class="mb-away__row mb-away__row--note" @click="emit('apps', update.slug)">
          <v-icon icon="$sync" size="20" aria-hidden="true" /><span class="mb-away__line">{{ update.line }}</span>
        </button>
      </li>
      <li v-for="task in summary.failed" :key="task.id">
        <button type="button" class="mb-away__row mb-away__row--note mb-away__row--failed" @click="emit('routine', task.chatId)">
          <v-icon icon="$errorFilled" size="20" aria-hidden="true" /><span class="mb-away__line">{{ task.line }}</span>
        </button>
      </li>
    </ul>
    <template #actions>
      <MercbotPill tone="dark" @click="emit('all-seen')">Mark all seen</MercbotPill>
    </template>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-away__list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

/* A row: a 44px target at least, the whole row going where it says. */
.mb-away__row {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 44px;
  padding: 6px;
  border: 0;
  border-radius: 16px;
  background: none;
  color: rgb(var(--v-theme-on-surface));
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.mb-away__row:hover {
  background: rgb(var(--v-theme-surface-container-high));
}

.mb-away__row:focus-visible {
  outline: 2px solid rgb(var(--v-theme-secondary));
  outline-offset: 2px;
}

.mb-away__row--more {
  padding-left: 12px;
  font-size: 14px;
  font-weight: 600;
  color: rgb(var(--v-theme-primary));
}

.mb-away__row--note {
  padding-left: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-away__row--failed .v-icon {
  color: rgb(var(--v-theme-error));
}

/* The room's picture, 80 × 48, with its mark at its corner: a hand for a card waiting, "@" for a mention, a dot for
   news. */
.mb-away__thumb {
  position: relative;
  flex: none;
  width: 80px;
  height: 48px;
  border-radius: 10px;
  overflow: visible;
}

.mb-away__thumb :deep(.mb-scene-thumb) {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: 10px;
}

.mb-away__thumb--card::after,
.mb-away__thumb--mention::after,
.mb-away__thumb--unread::after {
  position: absolute;
  top: -4px;
  right: -4px;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 12px;
  height: 12px;
  border: 2px solid rgb(var(--v-theme-surface-container-low));
  border-radius: 999px;
  background: rgb(var(--v-theme-primary));
  content: "";
}

.mb-away__thumb--card::after {
  min-width: 22px;
  height: 22px;
  background: rgb(var(--v-theme-tertiary));
}

.mb-away__thumb--mention::after {
  min-width: 20px;
  height: 20px;
  font-size: 11px;
  font-weight: 600;
  color: rgb(var(--v-theme-on-primary));
  content: "@";
}

.mb-away__hand {
  position: absolute;
  z-index: 1;
  top: -1px;
  right: -1px;
  color: rgb(var(--v-theme-on-tertiary));
}

.mb-away__text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.mb-away__name {
  overflow: hidden;
  font-size: 14px;
  font-weight: 600;
  line-height: 20px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-away__line {
  overflow: hidden;
  display: -webkit-box;
  font-size: 13px;
  line-height: 18px;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

@media (prefers-reduced-motion: no-preference) {
  .mb-away__row {
    transition: background-color 120ms;
  }
}
</style>
