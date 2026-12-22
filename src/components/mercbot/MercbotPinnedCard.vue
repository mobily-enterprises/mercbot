<script setup>
import { computed, ref, watch } from "vue";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import { chatsApi } from "./chatsApi.js";
import { itemIcon, itemType } from "./useBotLibrary.js";

// The notice board's card (amazing mode, D-322; plan item 29, design C-BOT-28): what is pinned in the room open, its
// bots' Library entries made here and pinned, read in one go for the room (chatsApi.pinned), on the shared frame, so a card
// in the chat. Read each time it opens; a page opens as the Library opens one (`open-page`). While it reads it says so;
// with nothing pinned it says how to pin; a read that failed says so, with Try again.
const props = defineProps({
  open: { type: Boolean, required: true },
  chat: { type: Object, default: null }
});
const emit = defineEmits(["close", "open-page"]);
const items = ref(null);
const failed = ref(false);

async function load() {
  const chat = props.chat;
  if (!chat) return;
  items.value = null;
  failed.value = false;
  try {
    const { items: pinned } = await chatsApi.pinned(String(chat.id));
    if (props.chat?.id === chat.id) items.value = pinned;
  } catch {
    failed.value = true;
  }
}
watch(() => [props.open, props.chat?.id], ([open]) => { if (open) load(); }, { immediate: true });
const title = computed(() => `Pinned in ${props.chat?.title || "this room"}`);

function openPage(item) {
  emit("open-page", { path: item.path, botId: item.botId, chatId: String(item.chatId) });
  emit("close");
}
</script>

<template>
  <MercbotDialogFrame :open="open" :title="title" :frame="{ class: 'mb-pinned-card' }" @close="emit('close')">
    <p v-if="failed" class="mb-pinned-card__line" role="alert">
      What's pinned here didn't load. <button type="button" class="mb-pinned-card__again" @click="load">Try again</button>
    </p>
    <v-skeleton-loader v-else-if="!items" type="list-item-two-line" aria-busy="true" aria-label="Loading what's pinned" />
    <p v-else-if="!items.length" class="mb-pinned-card__line">Nothing pinned yet: ask a bot to pin a page here.</p>
    <ul v-else class="mb-pinned-card__list">
      <li v-for="item in items" :key="`${item.botId}-${item.path}`" class="mb-pinned-card__item">
        <v-icon :icon="itemIcon(item)" size="20" />
        <span class="mb-pinned-card__name">{{ item.name }}</span>
        <span class="mb-pinned-card__kind">{{ itemType(item) }}</span>
        <v-btn v-if="item.kind === 'page'" variant="text" :aria-label="`Open ${item.name}`" @click="openPage(item)">Open</v-btn>
      </li>
    </ul>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-pinned-card__line {
  margin: 0;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-pinned-card__again {
  padding: 0;
  border: 0;
  background: none;
  color: rgb(var(--v-theme-primary));
  font: inherit;
  text-decoration: underline;
  cursor: pointer;
}

.mb-pinned-card__list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.mb-pinned-card__item {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 48px;
}

.mb-pinned-card__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-pinned-card__kind {
  font-size: 12px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
