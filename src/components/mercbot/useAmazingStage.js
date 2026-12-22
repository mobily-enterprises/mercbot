import { computed, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch } from "vue";
import { takeRect } from "./morph.js";
import { STAGE_ASK_KEY, TAPPED_CONTROL, filesOnStage, stageAsk, tappedBox } from "./stage.js";

/** How long after a tap a screen opened grows from what was tapped (a menu tile is gone as the menu closes). */
const TAP_FRESH = 1500;

/** No app on show, for a shell that puts none on the stage. */
const NO_APP = Object.freeze({ shown: () => null, hide: () => {} });

/**
 * The screen slot showing chat `chatId`'s computer on `page` (MercbotScreenSlot.vue: a room's, or the monitor beside
 * Mercbot, plan item 23), unless it's paused (its room shrunk to the band), or null: the live view grows from it.
 * @param {{ querySelectorAll: (selector: string) => Iterable<Element> } | null} page
 * @param {string} chatId
 */
export function screenSlotOn(page, chatId) {
  const slots = page ? [...page.querySelectorAll(".mb-screen-slot:not([data-screen='paused'])")] : [];
  return slots.find((slot) => slot.getAttribute("data-chat") === String(chatId)) || null;
}

/**
 * Amazing mode's stage in the shell (P9, plan item 22; MercbotStageHost.vue draws it): BotApp Center, a table of My
 * data and the file browser are put on it (`putOnStage`), growing from what was tapped; an open page and the computer's
 * full live view are on it whenever they're open, as the shell already holds them (`page`, `live`), so putting the
 * stage away closes the page or shrinks the live view, as Back did before. Another chat opened, or an app put on show,
 * puts it away; Mercbot in its corner asks about what's on it, in the composer (`ask`). Classic never reads it: there
 * BotApp Center and the files go to their pages, and the page and the live view cover the chat as before.
 * An app on show is on it too (`app`, plan item 24): opened from its bubble, it grows out of the bubble, and putting the
 * stage away hides it, still open, as the bubble's ring says; it's the shell's own app runtime (MercbotAppSwitcher's
 * frames), moved onto the stage once the stage is first drawn (`appsStaged`), never a second one.
 * @param {{
 *   amazing: import("vue").Ref<boolean>,
 *   chats: import("vue").Ref<Array<{ id: string }>>,
 *   currentChatId: () => string,
 *   page: import("vue").Ref<{ title: string } | null>,
 *   closePage: () => unknown,
 *   live: import("vue").Ref<object | null>,
 *   minimiseLive: () => unknown,
 *   closeLive?: () => unknown,
 *   draft: import("vue").Ref<string>,
 *   focusComposer: () => unknown,
 *   appShown: () => string,
 *   app?: { shown: () => ({ slug: string, name: string } | null), hide: () => unknown, open?: (app: object, path?: string) => unknown }
 * }} shell `live` the full live view (null while minimised or closed); `closeLive` closes it; `appShown` the app on show
 *   over the chat; `app` the open app on show and how to hide it (useAppDock.js), whose stage it is in amazing mode, and
 *   `open`, the dock's, which a draft's preview opens through (useDraftPreview.js)
 */
export function useAmazingStage({ amazing, chats, currentChatId, page, closePage, live, minimiseLive, closeLive, draft, focusComposer, appShown, app = NO_APP }) {
  // What the shell itself put on it (BotApp Center, a table, the files), whether that's out, and where it grew from.
  const placed = shallowRef(null);
  const out = ref(false);
  const grewFrom = shallowRef(null);

  // The last tap anywhere on the page (a menu's tiles are drawn outside the shell), to grow from.
  let tap = null;
  const noteTap = (event) => {
    if (amazing.value) tap = { box: tappedBox(event.target instanceof Element ? event.target.closest(TAPPED_CONTROL) : null), at: Date.now() };
  };
  const tapped = () => (tap && Date.now() - tap.at < TAP_FRESH ? tap.box : null);
  // readable-check: allow method-probe - platform object: there is no page outside a browser
  const doc = () => (typeof document === "undefined" ? null : document);
  onMounted(() => doc()?.addEventListener("click", noteTap, true));
  onBeforeUnmount(() => doc()?.removeEventListener("click", noteTap, true));

  /**
   * `screen` (MercbotStageHost's: { kind, title?, key?, props?, params? }) on the stage, growing from `from`, else from
   * what was just tapped; false in Classic, which has no stage.
   */
  function putOnStage(screen, from = tapped()) {
    if (!amazing.value) return false;
    placed.value = screen;
    grewFrom.value = from;
    out.value = true;
    return true;
  }
  /** The file browser at a chat's folder (the cabinet, the menu's Files), the chat by its id. */
  const putFiles = (chatId) => putOnStage(filesOnStage(chats.value.find((chat) => String(chat.id) === String(chatId)) || null));

  // A page or the live view opening grows from what was tapped (a page's card); the live view of a computer whose screen
  // slot is on the page grows from the slot itself, however it was opened (plan item 23), and is put away by closing it,
  // so it shrinks back into the slot, where its picture carries on (the slot is its small view), unless the person has
  // the computer: that only shrinks to the small view, as before, so they keep it.
  let liveFromSlot = false;
  watch(() => Boolean(page.value) || Boolean(live.value), (shown) => {
    if (!shown || !amazing.value) return;
    const slot = live.value && !page.value ? tappedBox(screenSlotOn(doc(), live.value.chatId)) : null;
    liveFromSlot = Boolean(slot);
    grewFrom.value = slot || tapped();
  }, { flush: "sync" });

  // An app put on show grows from what was tapped: its bubble, or a tile of BotApp Center; a draft's preview from its
  // card, noted as its Have a look was pressed (`app:<slug>`, useDraftPreview.js).
  const appOnShow = () => app.shown();
  watch(() => appOnShow()?.slug || "", (slug) => {
    if (slug && amazing.value && !page.value && !live.value) grewFrom.value = takeRect(`app:${slug}`) || tapped();
  }, { flush: "sync" });

  const stage = computed(() => {
    if (!amazing.value) return { open: false, screen: null, from: null, entry: true };
    if (page.value) return { open: true, screen: { kind: "page", title: page.value.title }, from: grewFrom.value, entry: false };
    if (live.value) return { open: true, screen: { kind: "live" }, from: grewFrom.value, entry: true };
    const shownApp = appOnShow();
    if (shownApp) return { open: true, screen: { kind: "app", title: shownApp.name || shownApp.slug, key: `app:${shownApp.slug}` }, from: grewFrom.value, entry: true };
    return { open: out.value, screen: placed.value, from: grewFrom.value, entry: true };
  });

  /**
   * The stage put away: the page closes, the live view shrinks (into its slot, when it grew from one), a screen of the
   * shell's own goes, kept as it is.
   */
  function putAway() {
    if (page.value) return closePage();
    if (live.value) return liveFromSlot && !live.value.inControl && closeLive ? closeLive() : minimiseLive();
    if (appOnShow()) return app.hide();
    out.value = false;
    return undefined;
  }
  /** Mercbot in its corner tapped: the stage goes, and the composer starts with `line`, ready for the rest. */
  function ask({ line }) {
    putAway();
    draft.value = line;
    focusComposer();
  }

  // Mercbot tapped in the header of an app on the stage (its own header is the stage's bar there, AppFrame.vue): he's
  // asked about what's on the stage, as his corner on the stage's bar asks (MercbotAppSwitcher.vue hears the frame).
  provide(STAGE_ASK_KEY, () => {
    const { screen } = stage.value;
    if (screen) ask(stageAsk(screen.kind, screen.title));
  });

  // Another chat, or an app put on show over the chat, puts the shell's own screen away.
  watch(currentChatId, () => { out.value = false; });
  watch(appShown, (slug) => { if (slug) out.value = false; });

  // The open apps' frames go onto the stage once it has been drawn (its place for them, MercbotStageHost's, is there
  // from then on), and stay there while amazing mode lasts; until then, and in Classic, they're where they always are.
  const drawn = ref(false);
  watch(() => stage.value.open, (open) => {
    if (open && !drawn.value) nextTick(() => { drawn.value = amazing.value; });
  }, { immediate: true });
  watch(amazing, (on) => { if (!on) drawn.value = false; });
  const appsStaged = computed(() => amazing.value && drawn.value);

  return { stage, putOnStage, putFiles, putAway, ask, appsStaged };
}
