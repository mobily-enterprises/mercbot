import { computed, ref, shallowRef, watch } from "vue";
import { appsApi } from "../apps/appsApi.js";
import { appsChanged, readApps } from "../apps/usePinnedApps.js";
import { chatsApi } from "./chatsApi.js";
import { notePublished } from "./draftArrival.js";
import { rememberRect } from "./morph.js";
import { askedText, draftAddress, pinOffer, previewBar, previewOf, previewRefresh } from "./previewStage.js";

/**
 * A draft's preview on the stage kept live (amazing mode, plan item 26; previewStage.js has the rules), provided by the
 * shell to the draft cards and the stage's bar under PREVIEW_KEY. `look` opens a card's draft, growing out of the card
 * (its box noted for the stage, useAmazingStage.js); a newer card for the same app in the preview's chat loads the
 * preview again in place (`refreshed` counts it, for the shimmer); `ask` sends the words to the Builder in that chat
 * through the shell's own send, `stop` is the shell's Stop there; `publish` publishes the draft as the card's Publish
 * does, then shows the app live; `pinAsked` and `keepAsBubble` are the owners' and admins' "keep it as a bubble for
 * everyone?".
 * @param {{
 *   on: () => boolean,
 *   currentChatId: () => string,
 *   messagesByChat: () => Record<string, Array<object>>,
 *   light: (chatId: string) => { working: boolean, mine: boolean, status: string, done?: number, total?: number },
 *   send: (payload: { text: string, quotes: unknown[], attachments: unknown[], replyTo: null }) => unknown,
 *   stop: (chatId: string) => unknown,
 *   openApp: (app: { slug: string, name: string }, path?: string) => unknown,
 *   shown: () => string
 * }} shell `light` the work light's (useWorkLight.js `of`), `send` the open chat's, `openApp` the one way an app opens
 *   (useOpenApp), `shown` the slug of the app on show
 */
export function useDraftPreview({ on, currentChatId, messagesByChat, light, send, stop, openApp, shown }) {
  const preview = shallowRef(null);
  const refreshed = ref(0);

  /** A card's Have a look: its draft on the stage, grown out of `element` (the card). False in Classic. */
  function look(message, chatId, element = null) {
    if (!on()) return false;
    const next = previewOf(message, chatId);
    preview.value = next;
    refreshed.value = 0;
    rememberRect(`app:${next.slug}`, element);
    openApp({ slug: next.slug, name: next.name }, draftAddress(next.slug));
    return true;
  }

  // The Builder saved the draft again: the preview takes it, loaded again where it is if it's on show.
  watch(() => previewRefresh(preview.value, preview.value ? messagesByChat()[preview.value.chatId] || [] : []), (newest) => {
    if (!newest) return;
    const now = preview.value;
    preview.value = { ...now, cardId: String(newest.id), versionId: newest.body?.versionId == null ? null : String(newest.body.versionId) };
    if (shown() !== now.slug) return;
    openApp({ slug: now.slug, name: now.name }, draftAddress(now.slug));
    refreshed.value += 1;
  });

  // The shimmer and its "Showing the newest draft" are the load they follow: put away (or another app shown), the preview
  // is shown again without them, so it never sweeps twice for one load.
  watch(shown, (slug) => {
    if (slug !== preview.value?.slug) refreshed.value = 0;
  });

  const bar = computed(() => previewBar({
    preview: preview.value, shown: shown(), here: currentChatId(), light: preview.value ? light(preview.value.chatId) : null
  }));

  /** Ask for changes: the words go to the Builder in the preview's chat, the open one. */
  function ask(text) {
    const said = askedText(text);
    if (!said || !bar.value.canAsk) return false;
    send({ text: said, quotes: [], attachments: [], replyTo: null });
    return true;
  }

  /** Stop: the Builder working in the preview's chat stops (the shell's Stop). */
  const stopWork = () => preview.value && stop(preview.value.chatId);

  /**
   * Publishes `slug`'s draft as the person (the card's Publish): its card says so wherever it shows, its bubble bursts,
   * the chat it came from is told (D-324), and the home's apps are read again. The preview, when it's that draft, shows
   * the app live. Answers the version's number; a refusal throws.
   * @param {string} slug
   * @param {string | number | null} chatId the card's chat
   */
  async function publish(slug, chatId = null) {
    const { number } = await appsApi.publish(slug);
    notePublished(slug, number);
    // The question is a nicety: the app is published whatever it says.
    if (chatId != null) chatsApi.appPublished(chatId).catch(() => {});
    appsChanged();
    const now = preview.value;
    if (now?.slug === slug) {
      preview.value = { ...now, published: number };
      if (shown() === slug) openApp({ slug, name: now.name }, `/apps/${slug}`);
    }
    return number;
  }

  /** After publishing: `{ id, pins }` when the person is asked to keep `slug` as a bubble for everyone, else null. */
  async function pinAsked(slug) {
    try {
      return pinOffer(await readApps().answer, slug);
    } catch {
      return null;
    }
  }

  /** Keep it as a bubble for everyone: the home's pins, with it last. A refusal throws. */
  async function keepAsBubble({ id, pins }) {
    await appsApi.setPins([...pins, id]);
    appsChanged();
  }

  return { on: computed(on), preview, refreshed, bar, look, ask, stop: stopWork, publish, pinAsked, keepAsBubble };
}
