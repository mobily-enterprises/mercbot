<script setup>
import { computed, defineAsyncComponent, inject, ref, watch } from "vue";
import { appsApi, errorText } from "@/components/apps/appsApi.js";
import { PAPER } from "@/theme/palettes.js";
import { fileUrl, isHtmlPage, pageCopyUrl } from "./filesApi.js";
import { doorwayLocation } from "./pageMessages.js";
import { useOpenApp } from "@/components/apps/useOpenApps.js";
import MercbotIconButton from "./MercbotIconButton.vue";
import MercbotMarkdownPage from "./MercbotMarkdownPage.vue";
import MercbotMenu from "./MercbotMenu.vue";
import MercbotPageFrame from "./MercbotPageFrame.vue";
import MercbotPageShare from "./MercbotPageShare.vue";
import MercbotPill from "./MercbotPill.vue";
import extensions from "./extensions.js";
import { addedItems } from "./addedActions.js";
import { CHAT_CARD_HOST_KEY, NO_CHAT_CARD_HOST, cardTray } from "./chatCardHost.js";
import { NO_LAYERS, swipeCloser, useLayer } from "./layerStack.js";
import { askedPagePanel, pagePanelAsked } from "./openTarget.js";

// A page open in place of the chat (D-74): close, its title, Share and a menu with Versions
// and a copy to download, over the page itself; the composer stays at the bottom, still sending to
// the bot, and closing goes back to the same place in the chat. `stamp` changes when the bot saves
// the page again, which shows the new version. An old Markdown page shows as it always did.
const props = defineProps({
  botId: { type: String, required: true },
  path: { type: String, required: true },
  title: { type: String, required: true },
  // The chat whose folder holds it (D-112 R6), or null for one in the bot's or the home's folder seen outside a chat.
  chatId: { type: String, default: null },
  // The home's name, for who can open the page.
  homeName: { type: String, default: "" },
  stamp: { type: String, default: "" },
  botName: { type: String, default: "The bot" },
  me: { type: String, default: "" },
  // The composer's height under the page (the chat's dock): the page ends above it, so nothing of the page scrolls under
  // the composer or the notices over it, and its end is always in reach.
  bottom: { type: Number, default: 0 },
  // On amazing mode's stage (MercbotStage.vue), whose bar has its title and its way out, and whose tray is its tray.
  staged: { type: Boolean, default: false }
});
const emit = defineEmits(["close", "toast", "failure"]);

const html = computed(() => isHtmlPage(props.path));
const frame = ref(null);
const shareOpen = ref(false);
const versionsOpen = ref(false);
// Versions loads as it first opens, not with the page (Speed pass), and stays mounted after.
const MercbotPageVersions = defineAsyncComponent(() => import("./MercbotPageVersions.vue"));
const versionsOpened = ref(false);
watch(versionsOpen, (open) => { if (open) versionsOpened.value = true; }, { flush: "sync" });
// Its Share or Versions asked by Mercbot (show_card page:share, page:versions; openTarget.js), opened as it shows.
watch(pagePanelAsked, (asked) => {
  const panel = askedPagePanel(asked, props);
  if (!panel) return;
  pagePanelAsked.value = null;
  (panel === "share" ? shareOpen : versionsOpen).value = true;
}, { immediate: true });
const copyUrl = computed(() => (html.value ? pageCopyUrl(props.botId, props.path, props.chatId) : fileUrl(props.botId, props.path, { chat: props.chatId })));
// What a copy built on Mercbot adds to the page's More menu (extensions.js pageActions, D-226).
const pageAdded = computed(() => addedItems(extensions.pageActions, { botId: props.botId, chatId: props.chatId, path: props.path, title: props.title }));

watch(() => props.stamp, () => frame.value?.reload());

/**
 * Amazing mode's cards (chatCardHost.js): the page covers the chat, so it has a tray of its own at its end, where a form
 * opened from it (Share, Versions, publishing, Report) or while it's open comes up as a card. Classic has none.
 * @type {import("./chatCardHost.js").ChatCardHost}
 */
const cards = inject(CHAT_CARD_HOST_KEY, NO_CHAT_CARD_HOST);
const placeTray = cardTray(cards);
// One way out (layerStack.js): its tray is a card-tray layer, under the cards in it; closed from the top (Escape, a swipe
// down from the page's top edge) it closes the page.
const layers = cards.layers || NO_LAYERS;
useLayer("tray", () => Boolean(cards.on?.value) && !props.staged, () => emit("close"), { entry: false, stack: layers });
const swipe = swipeCloser(layers, { edge: true });

// The doorway (D-40): the app opens the one way an app opens (D-202), at the screen asked for, only if it's one of
// this home's that the person may open; nothing comes back into the page.
const showApp = useOpenApp();
async function openApp(door) {
  try {
    const answer = await doorwayLocation(door, {
      getApp: (slug) => appsApi.get(slug),
      appAddress: (slug) => `/apps/${slug}`
    });
    if (answer.problem) emit("toast", answer.problem, "error");
    else {
      const query = new URLSearchParams(answer.location.query).toString();
      showApp({ slug: door.app }, query ? `${answer.location.path}?${query}` : answer.location.path);
    }
  } catch (error) {
    emit("toast", errorText(error, "That app couldn't open."), "error");
  }
}

function restored() {
  frame.value?.reload();
  emit("toast", "Version restored");
}
</script>

<template>
  <section
    class="mb-page-view"
    :class="{ 'mb-page-view--staged': staged }"
    :aria-label="`Page: ${title}`"
    :style="{ bottom: staged ? 0 : `${bottom + 20}px` }"
    @touchstart.passive="swipe.start($event, $event.currentTarget.getBoundingClientRect())"
    @touchend="swipe.end"
  >
    <header class="mb-page-view__bar">
      <template v-if="!staged">
        <MercbotIconButton icon="$close" label="Close page" @click="emit('close')" />
        <span class="mb-page-view__chip">
          <v-icon icon="$book2" size="16" />
          <span class="mb-page-view__title">{{ title }}</span>
        </span>
      </template>
      <MercbotPill v-if="html" tone="dark" @click="shareOpen = true">
        <v-icon icon="$iosShare" size="16" /> Share
      </MercbotPill>
      <MercbotMenu location="bottom end" :offset="6">
        <template #activator="{ props: menuProps }">
          <MercbotIconButton v-bind="menuProps" icon="$moreHoriz" label="More" />
        </template>
        <template #default="{ menu }">
          <v-list v-bind="menu" class="py-1" width="220" density="compact">
            <v-list-item v-if="html" role="menuitem" prepend-icon="$history" title="Versions" @click="versionsOpen = true" />
            <v-list-item role="menuitem" prepend-icon="$download" title="Download a copy" :href="copyUrl" />
            <v-list-item v-for="item in pageAdded" :key="item.title" role="menuitem" :prepend-icon="item.icon" :title="item.title" @click="item.run()" />
          </v-list>
        </template>
      </MercbotMenu>
    </header>
    <div class="mb-page-view__body">
      <div class="mb-page-view__sheet" :style="{ background: PAPER }">
        <MercbotPageFrame v-if="html" ref="frame" :bot-id="botId" :chat-id="chatId" :path="path" @open-app="openApp" @failure="emit('failure', $event)" />
        <MercbotMarkdownPage v-else :key="stamp" :bot-id="botId" :chat-id="chatId" :path="path" />
      </div>
      <div v-if="cards.on?.value && !staged" :ref="placeTray" class="mb-page-view__cards" />
    </div>
    <template v-if="html">
      <MercbotPageShare v-model="shareOpen" :bot-id="botId" :chat-id="chatId" :path="path" :title="title" :home-name="homeName" @copied="emit('toast', $event)" @failure="emit('failure', $event)" />
      <MercbotPageVersions v-if="versionsOpened" v-model="versionsOpen" :bot-id="botId" :chat-id="chatId" :path="path" :title="title" :bot-name="botName" :me="me" @restored="restored" />
    </template>
  </section>
</template>

<style scoped>
.mb-page-view {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  background: rgb(var(--v-theme-background));
}

.mb-page-view__bar {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
}

/* On the stage, under its bar: Share and More alone, at the end. */
.mb-page-view--staged .mb-page-view__bar {
  justify-content: flex-end;
  padding-top: 0;
}

.mb-page-view__chip {
  display: inline-flex;
  flex: 1;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 14px;
  font-weight: 600;
}

.mb-page-view__title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mb-page-view__body {
  flex: 1;
  min-height: 0;
  padding: 0 16px 16px;
  overflow-y: auto;
}

.mb-page-view__sheet {
  max-width: 900px;
  margin: 0 auto;
  overflow: hidden;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 12px;
}

/* Amazing mode's cards while the page is open: after the page, as wide as it. */
.mb-page-view__cards {
  max-width: 900px;
  margin: 0 auto;
}

@media (max-width: 599px) {
  .mb-page-view__body {
    padding: 0;
  }

  .mb-page-view__cards {
    padding: 0 16px 16px;
  }

  .mb-page-view__sheet {
    border-width: 1px 0;
    border-radius: 0;
  }
}
</style>
