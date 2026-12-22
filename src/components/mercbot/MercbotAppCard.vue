<script setup>
import { computed, ref, shallowRef, watch } from "vue";
import AppIconPicker from "../apps/AppIconPicker.vue";
import AppRenameDialog from "../apps/AppRenameDialog.vue";
import AppTile from "../apps/AppTile.vue";
import AppUpdateDialog from "../apps/AppUpdateDialog.vue";
import { appsApi, errorText } from "../apps/appsApi.js";
import { removeQuestion } from "../apps/appRemoval.js";
import { appsChanged } from "../apps/usePinnedApps.js";
import MercbotConfirmDialog from "./MercbotConfirmDialog.vue";
import MercbotDialogFrame from "./MercbotDialogFrame.vue";
import MercbotPill from "./MercbotPill.vue";
import { appCardActions, appFacts } from "./appBubbles.js";

// An app's card (amazing mode, P8, plan item 24): what a long press (or a right click, or Shift+F10) on its bubble
// opens, on the shared dialog frame, so it's a card in the chat. Its actions are BotApp Center's own for an app's tile
// (AppsHome.vue) and the bar of open apps' (MercbotAppSwitcher.vue), through the same dialogs and requests: Rename
// (AppRenameDialog), Picture (AppIconPicker), Keep as a bubble (the home's pins, which Classic's sidebar shows too),
// Update (AppUpdateDialog), Keep beside the chats (MercbotAppDock, a computer's), Close, Remove (asked first, as
// D-149 asks) and Details, said in the card. The server refuses anyone it isn't theirs; the card offers the home's
// owners and admins alone (`canManage`) what BotApp Center offers them alone. A change tells the page the home's apps
// changed (appsChanged), so the bubbles and every list of apps read them again.
const props = defineProps({
  // The bubble whose card it is (appBubbles.js: { slug, name, icon, color, picture, pinned, open, update, app }), or
  // null while closed.
  bubble: { type: Object, default: null },
  // The home's owners and admins rename, pin, update and remove (as the server says, appsApi.list's canManage).
  canManage: { type: Boolean, default: false },
  // The home's pinned apps' ids, which Keep as a bubble changes.
  pins: { type: Array, default: () => [] },
  // A computer's: Keep beside the chats.
  computer: { type: Boolean, default: false }
});
// "open" (bubble) opens the app; "beside" (bubble) keeps it beside the chats; "close-app" (slug) closes it on this
// device.
const emit = defineEmits(["close", "open", "beside", "close-app"]);

// The card's bubble kept while it closes, so its words stay as it goes.
const shown = shallowRef(props.bubble);
const details = ref(false);
// What the last action said, in the card (a status line, or the server's words when it went wrong).
const said = ref({ text: "", problem: false });
const tell = (text, problem = false) => { said.value = { text, problem }; };
// Opened again (or for another app), it starts afresh.
watch(() => props.bubble, (bubble) => {
  if (!bubble) return;
  shown.value = bubble;
  details.value = false;
  tell("");
});
const app = computed(() => shown.value?.app || {});
const actions = computed(() => (shown.value
  ? appCardActions(app.value, {
    canManage: props.canManage && Boolean(app.value.id),
    pinned: shown.value.pinned,
    open: shown.value.open,
    update: shown.value.update,
    computer: props.computer
  })
  : []));
// The line under its name: what it is to the person now.
const line = computed(() => {
  const bubble = shown.value;
  if (!bubble) return "";
  const marks = [bubble.open ? "Open" : "", bubble.draft ? "Your draft" : "", bubble.pinned ? "Kept as a bubble" : "", bubble.update ? "Has an update" : ""];
  return marks.filter(Boolean).join(" · ") || "In BotApp Center";
});
const facts = computed(() => appFacts(app.value));

const renaming = ref(null);
const picking = ref(false);
const savingIcon = ref(false);
const updating = ref(null);
const removeAsked = ref(false);
const pinning = ref(false);
const question = computed(() => removeQuestion({ name: shown.value?.name || "" }));

/** One of its actions, by appCardActions' id. */
function act(id) {
  const bubble = shown.value;
  if (!bubble) return undefined;
  const run = {
    rename: () => { renaming.value = { slug: bubble.slug, name: bubble.name }; },
    picture: () => { picking.value = true; },
    pin: togglePin,
    update: () => { updating.value = { slug: bubble.slug, name: bubble.name, forked: Boolean(app.value.forked) }; },
    beside: () => { emit("beside", bubble); emit("close"); },
    close: () => { emit("close-app", bubble.slug); emit("close"); },
    remove: () => { removeAsked.value = true; },
    details: () => { details.value = !details.value; }
  }[id];
  return run?.();
}

// Keep as a bubble: the home's pins, BotApp Center's Pin to sidebar, for everyone in the home.
async function togglePin() {
  const bubble = shown.value;
  const id = String(app.value.id);
  const next = bubble.pinned ? props.pins.filter((each) => String(each) !== id) : [...props.pins, id];
  pinning.value = true;
  try {
    await appsApi.setPins(next);
    tell(bubble.pinned ? `${bubble.name} floats only while it's open.` : `${bubble.name} floats as a bubble for everyone in the home.`);
    shown.value = { ...bubble, pinned: !bubble.pinned };
    appsChanged();
  } catch (error) {
    tell(errorText(error, "That didn't work. Try again."), true);
  } finally {
    pinning.value = false;
  }
}

async function saveIcon(look) {
  savingIcon.value = true;
  try {
    await appsApi.setAppIcon(shown.value.slug, look);
    picking.value = false;
    tell("Saved.");
    appsChanged();
  } catch (error) {
    tell(errorText(error, "The picture couldn't be saved."), true);
  } finally {
    savingIcon.value = false;
  }
}

function renamed(name) {
  renaming.value = null;
  tell(`Renamed ${name}.`);
}

function updated(message) {
  updating.value = null;
  tell(message);
  appsChanged();
}

async function remove() {
  const bubble = shown.value;
  try {
    await appsApi.removeApp(bubble.slug);
    emit("close-app", bubble.slug);
    appsChanged();
    emit("close");
  } catch (error) {
    tell(errorText(error, "It couldn't be removed."), true);
  }
}
</script>

<template>
  <MercbotDialogFrame :open="Boolean(bubble)" :title="shown?.name || ''" :width="420" :frame="{ class: 'mb-app-card', 'data-testid': 'app-card' }" @close="emit('close')">
    <template v-if="shown">
      <div class="mb-app-card__head">
        <span :class="['mb-app-card__tile', { 'mb-app-card__tile--draft': shown.draft }]">
          <AppTile :icon="shown.icon" :color="shown.color" :picture="shown.picture" :size="56" />
        </span>
        <span class="mb-app-card__line">{{ line }}</span>
      </div>
      <p v-if="said.text" :class="['mb-app-card__said', { 'mb-app-card__said--problem': said.problem }]" :role="said.problem ? 'alert' : 'status'">{{ said.text }}</p>
      <v-list class="mb-app-card__actions" density="comfortable" bg-color="transparent">
        <v-list-item
          v-for="action in actions"
          :key="action.id"
          :prepend-icon="action.icon"
          :title="action.title"
          :base-color="action.destructive ? 'error' : undefined"
          :disabled="action.id === 'pin' && pinning"
          :aria-expanded="action.id === 'details' ? String(details) : undefined"
          :data-testid="`app-card-${action.id}`"
          @click="act(action.id)"
        />
      </v-list>
      <ul v-if="details" class="mb-app-card__facts" aria-label="Details">
        <li v-for="fact in facts" :key="fact">{{ fact }}</li>
      </ul>
    </template>
    <template #actions>
      <MercbotPill @click="emit('close')">Close</MercbotPill>
      <MercbotPill tone="dark" data-testid="app-card-open" @click="emit('open', shown)">Open</MercbotPill>
    </template>
  </MercbotDialogFrame>
  <AppRenameDialog :app="renaming" @close="renaming = null" @renamed="renamed" />
  <AppIconPicker
    v-if="shown"
    v-model:open="picking"
    :name="shown.name"
    :slug="shown.slug"
    :icon="shown.icon"
    :color="shown.color"
    :picture="shown.picture"
    :saving="savingIcon"
    @save="saveIcon"
    @failed="tell($event, true)"
  />
  <AppUpdateDialog :app="updating" @close="updating = null" @updated="updated" @failed="(message) => { updating = null; tell(message, true); }" />
  <MercbotConfirmDialog v-model="removeAsked" :title="question.title" :text="question.text" :confirm-label="question.confirmLabel" @confirm="remove" />
</template>

<style scoped>
.mb-app-card__head {
  display: flex;
  gap: 16px;
  align-items: center;
}

/* Round, as its bubble is; a draft's ring dashed, as its bubble's. */
.mb-app-card__tile {
  display: inline-flex;
  flex: none;
  overflow: hidden;
  border-radius: 50%;
}

.mb-app-card__tile--draft {
  outline: 2px dashed rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

.mb-app-card__line {
  font-size: 14px;
  line-height: 20px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-app-card__said {
  margin: 12px 0 0;
  font-size: 13px;
  line-height: 18px;
  color: rgb(var(--v-theme-on-surface-variant));
}

.mb-app-card__said--problem {
  color: rgb(var(--v-theme-error));
}

.mb-app-card__actions {
  margin-top: 8px;
  padding: 0;
}

.mb-app-card__facts {
  margin: 4px 0 0;
  padding-left: 20px;
  font-size: 13px;
  line-height: 20px;
  color: rgb(var(--v-theme-on-surface-variant));
}
</style>
