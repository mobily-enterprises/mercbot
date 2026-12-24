<script setup>
import { computed, ref, watch } from "vue";
import { appFetch } from "@jskit-ai/http-runtime/client";
import { serverUrl } from "@/components/mercbot/serverUrl.js";
import extensions from "./extensions.js";
import { fileUrl, isHomePage, isHtmlPage, previewUrl } from "./filesApi.js";
import WEBSITE_PARTS from "./websiteParts.js";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotPill from "./MercbotPill.vue";

// A page's Share (D-74), from the page's viewer or the Library. Who can open it is where it's kept (D-112 R6, D13): a
// page in a chat's folder, everyone who can open that chat; one in the bot's folder or the home's, everyone in the
// home. What a copy built on Mercbot adds to a web page's Share (extensions.js, pageShareParts) shows under that, and so
// does its place on the home's own website (D-84), when that part is in: only for a page of the bot's folder or the
// home's (isHomePage), as the server shares no other. An older Markdown page offers its words to copy or its file to
// download. It is Mercbot's dialog frame (docs/ui-style.md, section 6), which gives the focus back as it closes.
const open = defineModel({ type: Boolean, default: false });
const props = defineProps({
  botId: { type: String, required: true },
  // The chat whose folder holds it, or null (MercbotPageFrame).
  chatId: { type: String, default: null },
  path: { type: String, required: true },
  title: { type: String, required: true },
  homeName: { type: String, default: "" }
});
const emit = defineEmits(["copied", "failure"]);

const html = computed(() => isHtmlPage(props.path));
const download = computed(() => fileUrl(props.botId, props.path, { chat: props.chatId }));
const homePage = computed(() => isHomePage(props.path));
const access = computed(() => (props.path.startsWith("/files/chat/")
  ? { icon: "$group", name: "Everyone who can open this chat", note: "Can open it, like every file in this chat" }
  : { icon: "$home", name: `Everyone in ${props.homeName || "this home"}`, note: "Can open it, like every file in the home" }));
// The added parts this person sees, asked each time the Share of a web page opens; a failed answer hides the part.
const parts = ref([]);
watch(open, async (now) => {
  parts.value = [];
  if (!now || !homePage.value) return;
  const answers = await Promise.all(extensions.pageShareParts.map((part) => (part.visible ? part.visible().catch(() => false) : true)));
  if (open.value) parts.value = extensions.pageShareParts.filter((_part, at) => answers[at]);
}, { immediate: true });

/** A Markdown page's words, read while the clipboard waits, so the copy still counts as the person's click. */
async function pageText() {
  const response = await appFetch(serverUrl(previewUrl(props.botId, props.path, props.chatId)), { credentials: "include" });
  const body = await response.json().catch(() => ({}));
  // Its status goes with it, so the shell says the server's refusal (accountApi.js saidByServer).
  if (!response.ok) throw Object.assign(new Error(body.error || "The page didn't load."), { status: response.status, code: body.code || null, details: body.details || null });
  return new Blob([String(body.text || "")], { type: "text/plain" });
}

async function copyText() {
  try {
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": pageText() })]);
    emit("copied", "Page copied");
  } catch (error) {
    emit("failure", error);
  }
}
</script>

<template>
  <MercbotDialogFrame :open="open" :title="`Share “${title}”`" scrim="scrim" :opacity="0.3" @close="open = false">
    <section class="mb-page-share">
      <div class="mb-page-share__row">
        <span class="mb-page-share__glyph"><v-icon :icon="access.icon" size="18" /></span>
        <span class="mb-page-share__text">
          <span class="mb-page-share__name">{{ access.name }}</span>
          <span class="mb-page-share__note">{{ access.note }}</span>
        </span>
      </div>

      <template v-if="html">
        <template v-if="open && homePage">
          <component :is="part.component" v-for="(part, at) in parts" :key="at" :bot-id="botId" :chat-id="chatId" :path="path" @copied="emit('copied', $event)" />
          <component :is="WEBSITE_PARTS.pageShare" v-if="WEBSITE_PARTS.pageShare" :bot-id="botId" :chat-id="chatId" :path="path" @copied="emit('copied', $event)" />
        </template>
      </template>

      <div v-else class="mb-page-share__actions mb-page-share__actions--even">
        <MercbotPill class="mb-page-share__button" @click="copyText">
          <v-icon icon="$contentCopy" size="16" /> Copy text
        </MercbotPill>
        <!-- Inside a phone app its address is "" until its signed link comes (serverAddress.js): offered once it has. -->
        <MercbotPill v-if="download" class="mb-page-share__button" :href="download" :download="`${title}.md`">
          <v-icon icon="$download" size="16" /> Download
        </MercbotPill>
      </div>
    </section>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-page-share {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.mb-page-share__row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 4px 0;
}

.mb-page-share__glyph {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: rgb(var(--v-theme-surface-container-high));
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
  font-weight: 600;
}

.mb-page-share__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  font-size: 13px;
}

.mb-page-share__name {
  font-size: 13px;
  font-weight: 600;
}

.mb-page-share__note {
  color: rgb(var(--v-theme-on-surface-variant));
  font-size: 12px;
}

.mb-page-share__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}

.mb-page-share__actions--even {
  display: grid;
  grid-template-columns: 1fr 1fr;
}

/* The pill (.mb-set-pill, section 6), centred in its half of the row. */
.mb-page-share__button {
  justify-content: center;
}

</style>
