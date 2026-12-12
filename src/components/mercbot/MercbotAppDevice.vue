<script setup>
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotNotifyNudge from "./MercbotNotifyNudge.vue";
import MercbotPill from "./MercbotPill.vue";
import { chatTitle } from "./chatView.js";
import { readShare, waitForChat } from "./sharedIn.js";

// Mercbot as an app on this device (D-133): the installed app's shortcuts (?go=new-chat), what another app shares into
// Mercbot (?go=share, kept by the service worker until a chat is chosen) and the unread count on the app's icon. Asking
// for notifications is MercbotNotifyNudge.vue's, as Mercbot opens. The invitation to install is the shell's install
// section, and the install guide the whole app's (D-157). Opened again while Mercbot is open (the manifest's
// launch_handler focus-existing), a quick action or a share arrives in launchQueue and goes where its address says.
const props = defineProps({
  // The shell's New chat, the person's chats and their id.
  newChat: { type: Function, required: true },
  chats: { type: Array, required: true },
  me: { type: String, default: "" },
  selectChat: { type: Function, required: true },
  openChatId: { type: Function, required: true },
  // Puts what was shared into the open chat's message box: { text, files }.
  attach: { type: Function, required: true }
});
const emit = defineEmits(["failure"]);
const route = useRoute();
const router = useRouter();

/** A failure in the person's words, for the shell's message. */
const said = (words) => Object.assign(new Error(words), { said: words });

// The shortcuts and sharing arrive as ?go=…; each is done once, then the address is left as it was.
// The chat picker is in the shared dialog frame (docs/ui-style.md, section 6), which gives the focus back as it closes.
const shared = ref(null);
const sharedFilter = ref("");
function dropGo() {
  const { go: _go, key: _key, refused: _refused, ...rest } = route.query;
  router.replace({ query: rest });
}
const UNREADABLE = "What you shared couldn't be read. Share it again from the other app.";
// A share the service worker refused, past what one share may hold (src/public/sw.js SHARE_FILES, SHARE_BYTES: the
// numbers stay alike), said in these words whatever else the address says.
const REFUSED_SHARE = {
  files: "Mercbot takes up to 10 files in one share. Share fewer from the other app.",
  size: "Mercbot takes up to 100 MB in one share. Share less from the other app."
};
/** A shortcut's or a share's ?go= (with a share's key, or why the share was refused), done here in the shell. */
function goTo(go, key, refused = "") {
  if (go === "new-chat") props.newChat();
  if (go === "share" && refused) emit("failure", said(Object.hasOwn(REFUSED_SHARE, refused) ? REFUSED_SHARE[refused] : UNREADABLE));
  else if (go === "share" && /^[a-z0-9]{4,40}$/u.test(key)) {
    takeShared(key).catch(() => emit("failure", said(UNREADABLE)));
  }
}
watch(() => route.query.go, (go) => {
  if (!go) return;
  const key = typeof route.query.key === "string" ? route.query.key : "";
  const refused = typeof route.query.refused === "string" ? route.query.refused : "";
  dropGo();
  goTo(go, key, refused);
}, { immediate: true });

// The installed app opened again while this page is open: the launch's address arrives in launchQueue. New room and a
// share are done here, Recurring tasks is Settings' address, anything else (the Files quick action) goes through the
// start page as on a first launch. The launch that opened this page was done as it opened, so it isn't done again.
function launched(target) {
  const url = new URL(target, window.location.origin);
  if (url.origin !== window.location.origin) return;
  const go = url.searchParams.get("go") || "";
  const settings = url.searchParams.get("settings") || "";
  if (url.pathname === "/" && (go === "new-chat" || go === "share")) goTo(go, url.searchParams.get("key") || "", url.searchParams.get("refused") || "");
  else if (url.pathname === "/" && settings && !go) router.replace({ query: { ...route.query, settings } });
  else router.push(`${url.pathname}${url.search}`);
}
onMounted(() => {
  if (typeof window === "undefined" || !("launchQueue" in window)) return;
  // The address this page was opened at, before the start page took it on into the home.
  const [opened] = window.performance.getEntriesByType("navigation");
  const first = opened?.name || "";
  let opening = true;
  window.launchQueue.setConsumer((params) => {
    const target = params?.targetURL || "";
    const already = opening && target === first;
    opening = false;
    if (target && !already) launched(target);
  });
});

/** What another app shared under `key`: the chat picker opens with it, or the person hears it's gone. */
async function takeShared(key) {
  const share = await readShare(key);
  if (share.gone) {
    emit("failure", said("What you shared is no longer here. Share it again from the other app."));
    return;
  }
  sharedFilter.value = "";
  shared.value = share;
}
const sharedSummary = computed(() => {
  if (!shared.value) return "";
  const count = shared.value.files.length;
  if (!count) return shared.value.text.length > 80 ? `${shared.value.text.slice(0, 79)}…` : shared.value.text;
  return count === 1 ? shared.value.files[0].name : `${count} files`;
});
// The chats a share can go to: the person's own, not archived. The picker lists the first 50 that match, and says how
// many more there are, to be found by name. The chats are the ones the shell already holds, its sidebar's.
const listable = (chat) => !chat.visiting && !chat.archivedAt;
const LISTED = 50;
const matching = computed(() => {
  const words = sharedFilter.value.trim().toLowerCase();
  return props.chats
    .filter(listable)
    .map((chat) => ({ id: String(chat.id), title: chatTitle(chat, props.me) }))
    .filter((chat) => !words || chat.title.toLowerCase().includes(words));
});
const choices = computed(() => matching.value.slice(0, LISTED));
const moreWords = computed(() => (matching.value.length > LISTED
  ? `Showing ${LISTED} of ${matching.value.length} chats. Type more of a chat's name to find it.`
  : ""));
// With nothing listed: no chats yet, or (only for a search) none by that name.
const emptyWords = computed(() => {
  if (choices.value.length) return "";
  return props.chats.some(listable) && sharedFilter.value.trim() ? "No chat by that name." : "No chats yet.";
});
async function sendTo(chatId) {
  const payload = shared.value;
  shared.value = null;
  props.selectChat(chatId);
  // The chat opens, then its message box takes what was shared; never another chat's.
  if (!(await waitForChat(props.openChatId, chatId))) {
    shared.value = payload;
    emit("failure", said("That chat didn't open. Choose it again."));
    return;
  }
  await nextTick();
  props.attach(payload);
}

// The app's icon shows how many chats have news, where the device shows a count (installed, on Android and computers).
const unreadChats = computed(() => props.chats.filter((chat) => chat.unread && !chat.muted).length);
watch(unreadChats, (count) => {
  if (!("setAppBadge" in navigator)) return;
  (count ? navigator.setAppBadge(count) : navigator.clearAppBadge()).catch(() => {});
}, { immediate: true });
</script>

<template>
  <!-- While notifications are off on this device: the question as Mercbot opens, then a bar at the top (notifyNudge.js). -->
  <MercbotNotifyNudge @failure="emit('failure', $event)" />

  <MercbotDialogFrame :open="Boolean(shared)" title="Send to a chat" @close="shared = null">
    <p class="mb-app-share__what">{{ sharedSummary }}</p>
    <v-text-field v-model="sharedFilter" density="compact" variant="outlined" hide-details placeholder="Find a chat" autofocus />
    <v-list density="compact" class="mb-app-share__list">
      <v-list-item v-for="chat in choices" :key="chat.id" min-height="40" @click="sendTo(chat.id)">
        <span class="mb-app-share__chat">{{ chat.title }}</span>
      </v-list-item>
      <p v-if="emptyWords" class="mb-app-share__empty">{{ emptyWords }}</p>
      <p v-if="moreWords" class="mb-app-share__empty" role="status">{{ moreWords }}</p>
    </v-list>
    <template #actions>
      <MercbotPill @click="shared = null">Cancel</MercbotPill>
    </template>
  </MercbotDialogFrame>
</template>

<style scoped>
.mb-app-share__what,
.mb-app-share__empty {
  margin: 0 0 12px;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
  overflow-wrap: anywhere;
}

.mb-app-share__list {
  max-height: 320px;
  margin-top: 8px;
  overflow-y: auto;
  background: transparent;
}

.mb-app-share__chat {
  font-size: 14px;
}

.mb-app-share__empty {
  margin: 12px 16px;
}
</style>
