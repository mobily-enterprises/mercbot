<script setup>
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import MercbotNotifyNudge from "./MercbotNotifyNudge.vue";
import { chatTitle } from "./chatView.js";
import { readShare, waitForChat } from "./sharedIn.js";
import { useReturnFocus } from "./useReturnFocus.js";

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
const shared = ref(null);
useReturnFocus(() => Boolean(shared.value));
const sharedFilter = ref("");
function dropGo() {
  const { go: _go, key: _key, ...rest } = route.query;
  router.replace({ query: rest });
}
/** A shortcut's or a share's ?go= (with a share's key), done here in the shell. */
function goTo(go, key) {
  if (go === "new-chat") props.newChat();
  if (go === "share" && /^[a-z0-9]{4,40}$/u.test(key)) {
    takeShared(key).catch(() => emit("failure", said("What you shared couldn't be read. Share it again from the other app.")));
  }
}
watch(() => route.query.go, (go) => {
  if (!go) return;
  const key = typeof route.query.key === "string" ? route.query.key : "";
  dropGo();
  goTo(go, key);
}, { immediate: true });

// The installed app opened again while this page is open: the launch's address arrives in launchQueue. New room and a
// share are done here, Recurring tasks is Settings' address, anything else (the Files quick action) goes through the
// start page as on a first launch. The launch that opened this page was done as it opened, so it isn't done again.
function launched(target) {
  const url = new URL(target, window.location.origin);
  if (url.origin !== window.location.origin) return;
  const go = url.searchParams.get("go") || "";
  const settings = url.searchParams.get("settings") || "";
  if (url.pathname === "/" && (go === "new-chat" || go === "share")) goTo(go, url.searchParams.get("key") || "");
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
const choices = computed(() => {
  const words = sharedFilter.value.trim().toLowerCase();
  return props.chats
    .filter((chat) => !chat.visiting && !chat.archivedAt)
    .map((chat) => ({ id: String(chat.id), title: chatTitle(chat, props.me) }))
    .filter((chat) => !words || chat.title.toLowerCase().includes(words))
    .slice(0, 50);
});
// With nothing listed: no chats yet, or (only for a search) none by that name.
const emptyWords = computed(() => {
  if (choices.value.length) return "";
  const listable = props.chats.some((chat) => !chat.visiting && !chat.archivedAt);
  return listable && sharedFilter.value.trim() ? "No chat by that name." : "No chats yet.";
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

  <v-dialog :model-value="Boolean(shared)" width="420" scrim="scrim" :opacity="0.5" @update:model-value="(value) => !value && (shared = null)">
    <div class="mb-app-share">
      <p class="mb-app-share__title">Send to a chat</p>
      <p class="mb-app-share__what">{{ sharedSummary }}</p>
      <v-text-field v-model="sharedFilter" density="compact" variant="outlined" hide-details placeholder="Find a chat" autofocus />
      <v-list density="compact" class="mb-app-share__list">
        <v-list-item v-for="chat in choices" :key="chat.id" min-height="40" @click="sendTo(chat.id)">
          <span class="mb-app-share__chat">{{ chat.title }}</span>
        </v-list-item>
        <p v-if="emptyWords" class="mb-app-share__empty">{{ emptyWords }}</p>
      </v-list>
      <div class="mb-app-share__actions">
        <v-btn variant="text" @click="shared = null">Cancel</v-btn>
      </div>
    </div>
  </v-dialog>
</template>

<style scoped>
.mb-app-share__title {
  margin: 0;
  font-size: 16px;
  font-weight: 500;
}

.mb-app-share {
  position: relative;
  padding: 24px;
  border-radius: 16px;
  background: rgb(var(--v-theme-surface-container-high));
  color: rgb(var(--v-theme-on-surface));
}

.mb-app-share__what,
.mb-app-share__empty {
  margin: 0 0 16px;
  font-size: 13px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-app-share__what {
  margin: 4px 0 12px;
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

.mb-app-share__actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 8px;
}
</style>
