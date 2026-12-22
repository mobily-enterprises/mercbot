<script setup>
import { computed, inject, nextTick, onBeforeUnmount, ref, useId, watch } from "vue";
import { useDisplay } from "vuetify";
import { CHAT_CARD_HOST_KEY, NO_CHAT_CARD_HOST, revealCard } from "./chatCardHost.js";
import { useReturnFocus } from "./useReturnFocus.js";

// JSKIT's Dialog role (shell-web's UI kit) in Mercbot's shared dialog frame (docs/ui-style.md, section 6, the `.mb-ctemp`
// CSS): a head with the title, which names the dialog (Vuetify's own, role="dialog"), and its close (first on a phone, which it fills, last
// otherwise), the body, and a foot with the actions, the main one last. Escape, a click outside and the close ask the
// view to close it (`close`); the view decides, and as it closes the frame gives focus back to what opened it
// (useReturnFocus.js). The body and actions are made afresh each time it opens, so a field's autofocus takes the focus.
// Mercbot's own short dialogs take it too: `width` is the frame's width on a computer (420px, the narrowest, up to 760),
// `frame` the attributes of the frame itself (a class or a test id its view finds it by), and `form` a class that makes
// the body and the foot one form, whose submit (Enter in a field, or a submit button in the foot) is `submit`.
//
// A card in the chat (amazing mode, D-322; the owner, 21 Dec 2026: "ANY form is a card that comes up in the chat"):
// where the shell gives the frame a place at the end of the open chat (`mercbot.chat-card-host`, MercbotShell.vue, only
// in amazing mode), the same frame, head, body and foot show there as a card in the conversation instead of a dialog,
// under `intro` (Mercbot's line saying what it's for) when it has one: a dialog that leaves the chat usable, named by its
// title, which takes the keyboard as it opens, and scrolled to show whole as it opens (chatCardHost.js revealCard). Nothing else
// changes for the view: the same `close`, `submit` and `after-leave`. One opened from inside a dialog stays a dialog
// over it, so it never hides behind one. `closable` false leaves out the close, for a card that stays until it's done;
// `persistent` holds it open while its work is under way (New home making the home, an import importing): its close is
// there but unavailable, and Escape, Back and a click outside leave it open, as a card and as a dialog.
const props = defineProps({
  open: { type: Boolean, required: true },
  title: { type: String, required: true },
  width: { type: Number, default: 420 },
  frame: { type: Object, default: () => ({}) },
  form: { type: String, default: "" },
  intro: { type: String, default: "" },
  closable: { type: Boolean, default: true },
  persistent: { type: Boolean, default: false }
});
// `after-leave`: it has finished closing, so a view may let go of what its body showed.
const emit = defineEmits(["close", "submit", "after-leave"]);
useReturnFocus(() => props.open);
// A phone, by usePhone.js's rule, read here rather than through it: the frame is in every page's first load (JSKIT's
// own dialogs use it), which takes no module it can do without (firstLoadImports.vitest.js).
const display = useDisplay();
const phone = computed(() => display.width.value < 600);
const titleId = useId();
const shown = ref(props.open);
watch(() => props.open, (open) => {
  if (open) shown.value = true;
});
const frameWidth = computed(() => (phone.value ? undefined : { width: `min(${props.width}px, calc(100vw - 48px))` }));

/** The chat's place for cards (chatCardHost.js), while amazing mode shows the chat. @type {import("./chatCardHost.js").ChatCardHost} */
const host = inject(CHAT_CARD_HOST_KEY, NO_CHAT_CARD_HOST);
// Whether it was opened from inside a dialog, as it opened: then it's a dialog too, over that one.
const fromDialog = ref(false);
const card = ref(null);
const asCard = computed(() => Boolean(host.element.value) && !fromDialog.value);
// What keeps a card just opened in view as it grows (revealCard), let go as it closes.
let stopRevealing = null;
watch(() => props.open, (open) => {
  stopRevealing?.();
  stopRevealing = null;
  if (!open) {
    if (asCard.value) nextTick(() => { shown.value = false; emit("after-leave"); });
    return;
  }
  const focused = typeof document === "undefined" ? null : document.activeElement;
  fromDialog.value = Boolean(focused && focused.closest(".v-dialog"));
  nextTick(() => {
    if (asCard.value && card.value && props.open) stopRevealing = revealCard(card.value, host.coveredTo ? host.coveredTo : () => null);
  });
}, { immediate: true });
onBeforeUnmount(() => stopRevealing?.());

// One way out (amazing mode, layerStack.js, given through the host): an open card is a layer, so Back and Escape close
// it, the newest card first, as its close does. A card with input not sent yet (`edited`) is the chat's it was filled in:
// going elsewhere leaves it there, out of sight and out of the layers, and it's there again on coming back, never
// dropped. A card with nothing typed in comes along to the chat open, as before. Read here rather than imported: the
// frame is in every page's first load (firstLoadImports.vitest.js).
const edited = ref(false);
const cardChat = ref("");
const openChat = () => host.chatId?.value || "";
watch(() => props.open, (open) => {
  if (!open) return;
  edited.value = false;
  cardChat.value = openChat();
}, { immediate: true });
watch(openChat, (chatId) => {
  if (!edited.value || !cardChat.value) cardChat.value = chatId;
});
const here = computed(() => !edited.value || !cardChat.value || cardChat.value === openChat());
let leaveLayers = null;
// Held open (`persistent`), it refuses to close and is a layer again at once, so it stays the topmost.
const refused = ref(0);
watch(() => [props.open && asCard.value && here.value && props.closable, refused.value], ([layer]) => {
  leaveLayers?.();
  const close = () => (props.persistent ? (refused.value += 1) : emit("close"));
  leaveLayers = layer && host.layers ? host.layers.open({ kind: "card", close }) : null;
}, { immediate: true });
onBeforeUnmount(() => leaveLayers?.());
// Shown as a card, it's counted on the host while it is (chatCardHost.js cardsShown).
let letCardGo = null;
watch(() => props.open && asCard.value && here.value, (showing) => {
  letCardGo?.();
  letCardGo = showing && host.showCard ? host.showCard() : null;
}, { immediate: true });
onBeforeUnmount(() => letCardGo?.());
// A swipe down the card's head closes the topmost layer, as Back does (layerStack.js swipedDown, its 64px written here
// for the same reason).
let headTouch = null;
const touchAt = (event) => ({ x: event.changedTouches[0].clientX, y: event.changedTouches[0].clientY });
function headSwipeStart(event) {
  headTouch = touchAt(event);
}
function headSwipeEnd(event) {
  const from = headTouch;
  headTouch = null;
  if (!from || !host.layers) return;
  const to = touchAt(event);
  if (to.y - from.y >= 64 && Math.abs(to.x - from.x) < to.y - from.y) host.layers.closeTop();
}
</script>

<template>
  <Teleport v-if="asCard" :to="host.element.value">
    <section v-if="open" v-show="here" ref="card" class="mb-dialog-card" role="dialog" aria-modal="false" :aria-labelledby="titleId" @input="edited = true">
      <p v-if="intro" class="mb-dialog-card__intro">{{ intro }}</p>
      <div v-bind="frame" class="mb-ctemp mb-dialog-frame mb-ctemp--card" :style="{ maxWidth: `${width}px` }">
        <div class="mb-ctemp__head" @touchstart.passive="headSwipeStart" @touchend="headSwipeEnd">
          <h2 :id="titleId" class="mb-ctemp__title" tabindex="-1">{{ title }}</h2>
          <button v-if="closable" type="button" class="mb-ctemp__close" aria-label="Close" :disabled="persistent" @click="emit('close')">
            <v-icon icon="$close" size="14" />
          </button>
        </div>
        <form v-if="form" :class="['mb-dialog-frame__form', form]" @submit.prevent="emit('submit')">
          <div class="mb-ctemp__body mb-ctemp__scroll"><slot /></div>
          <div v-if="$slots.actions" class="mb-ctemp__foot"><slot name="actions" /></div>
        </form>
        <template v-else>
          <div class="mb-ctemp__body mb-ctemp__scroll"><slot /></div>
          <div v-if="$slots.actions" class="mb-ctemp__foot"><slot name="actions" /></div>
        </template>
      </div>
    </section>
  </Teleport>
  <v-dialog
    v-else
    :model-value="open"
    width="auto"
    :fullscreen="phone"
    :persistent="persistent"
    @update:model-value="(value) => value || emit('close')"
    :aria-labelledby="titleId"
    @after-leave="shown = false; emit('after-leave')"
  >
    <div v-bind="frame" class="mb-ctemp mb-dialog-frame" :class="{ 'mb-ctemp--phone': phone }" :style="frameWidth">
      <div class="mb-ctemp__head">
        <button v-if="phone && closable" type="button" class="mb-ctemp__close" aria-label="Close" :disabled="persistent" @click="emit('close')">
          <v-icon icon="$close" size="18" />
        </button>
        <h2 :id="titleId" class="mb-ctemp__title">{{ title }}</h2>
        <!-- A dialog's own actions in its title bar (Change template's Change on a phone); a card has them at its foot. -->
        <slot name="head-actions" />
        <button v-if="!phone && closable" type="button" class="mb-ctemp__close" aria-label="Close" :disabled="persistent" @click="emit('close')">
          <v-icon icon="$close" size="14" />
        </button>
      </div>
      <template v-if="shown">
        <form v-if="form" :class="['mb-dialog-frame__form', form]" @submit.prevent="emit('submit')">
          <div class="mb-ctemp__body mb-ctemp__scroll"><slot /></div>
          <div v-if="$slots.actions" class="mb-ctemp__foot"><slot name="actions" /></div>
        </form>
        <template v-else>
          <div class="mb-ctemp__body mb-ctemp__scroll"><slot /></div>
          <div v-if="$slots.actions" class="mb-ctemp__foot"><slot name="actions" /></div>
        </template>
      </template>
    </div>
  </v-dialog>
</template>

<style scoped src="./MercbotChangeTemplateDialog.css"></style>
<style scoped>
/* A short dialog: as tall as its body, at its width (the frame's narrowest unless the view asks for more); on a phone
   the frame fills the screen. */
.mb-dialog-frame:not(.mb-ctemp--phone) {
  height: auto;
}

/* A form holding the body and the foot: the body scrolls between the head and the foot, as without one. */
.mb-dialog-frame__form {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
}

/* A card in the chat: the frame's head, body and foot, as wide as the chat's column allows up to the frame's width, as
   tall as what it holds, in a bordered card among the messages, under Mercbot's line saying what it's for. */
.mb-dialog-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 16px 0 8px;
}

.mb-dialog-card__intro {
  margin: 0;
  font-size: 15px;
  line-height: 22px;
  color: rgb(var(--v-theme-on-surface));
}

.mb-ctemp--card {
  width: 100%;
  height: auto;
  max-height: none;
  border: 1px solid rgb(var(--v-theme-outline-variant));
  border-radius: 20px;
  background: rgb(var(--v-theme-surface-container-low));
}

.mb-ctemp--card .mb-ctemp__scroll {
  overflow: visible;
}

/* Its title takes the keyboard as it opens: ringed for the keyboard, never as a tap opened it. */
.mb-ctemp--card .mb-ctemp__title:focus:not(:focus-visible) {
  outline: none;
}
</style>
