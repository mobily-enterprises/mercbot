import { computed } from "vue";

// A draft's preview on the stage (amazing mode, plan item 26; design C-APP-14, C-APP-16; J3 steps 8 to 10): the draft
// card's Have a look grows the app's draft out of the card onto the stage, the one way an app opens (D-202), with a bar
// over it: "Practice data", an Ask for changes field that sends to the Builder in the chat the card is in, Stop while
// the Builder works there (the shell's Stop), and Publish, asked once more in the bar as publishing is for everyone.
// When the Builder saves the draft again (a new draft card for the app in that chat) the preview loads it in place,
// with one shimmer across it. Published, the preview shows the app live, and the home's owners and admins are asked
// whether it floats as a bubble for everyone (the home's pins). useDraftPreview.js keeps it live; MercbotPreviewBar.vue
// draws the bar. Classic has none of it: there the card's Preview opens the draft as before.

/** The key the shell provides the preview under (useDraftPreview.js). */
export const PREVIEW_KEY = Symbol("mercbot.draft-preview");

/**
 * What the shell provides (useDraftPreview.js).
 * @typedef {{ on: import("vue").ComputedRef<boolean>, preview: import("vue").Ref<ReturnType<typeof previewOf> | null>,
 *   refreshed: import("vue").Ref<number>, bar: import("vue").ComputedRef<ReturnType<typeof previewBar>>,
 *   look: (message: object, chatId: string | number | null, element?: Element | null) => boolean,
 *   ask: (text: string) => boolean, stop: () => unknown,
 *   publish: (slug: string, chatId?: string | number | null) => Promise<number | string | null>,
 *   pinAsked: (slug: string) => Promise<{ id: string, pins: string[] } | null>,
 *   keepAsBubble: (pin: { id: string, pins: string[] }) => Promise<void> }} DraftPreview
 */

/**
 * No preview, where no shell gives one (Classic, an app's own chat): the card's Preview opens the draft as before.
 * @type {DraftPreview}
 */
export const NO_PREVIEW = {
  on: computed(() => false),
  preview: computed(() => null),
  refreshed: computed(() => 0),
  bar: computed(() => ({ show: false })),
  look: () => false,
  ask: () => false,
  stop: () => {},
  publish: async () => null,
  pinAsked: async () => null,
  keepAsBubble: async () => {}
};

/** The address a draft opens at, as BotApp Center's tile and the card's Preview open it. */
export const draftAddress = (slug) => `/apps/${slug}?version=draft`;

/**
 * The preview a draft card opens: its app, the chat it's in (where the Builder hears changes asked for) and the card
 * (so a newer card for the same app in that chat is the draft saved again).
 * @param {{ id: string | number, body: { slug: string, name?: string, versionId?: string | null } }} message
 * @param {string | number} chatId
 */
export function previewOf(message, chatId) {
  const { slug, name, versionId = null } = message.body;
  return { slug, name: name || slug, chatId: String(chatId), cardId: String(message.id), versionId: versionId == null ? null : String(versionId), published: null };
}

/**
 * The newest draft card for app `slug` among a chat's messages (oldest first), or null.
 * @param {Array<{ id: string | number, kind: string, body?: { slug?: string } }>} messages
 * @param {string} slug
 */
export function newestDraftCard(messages, slug) {
  for (let at = (messages || []).length - 1; at >= 0; at -= 1) {
    const message = messages[at];
    if (message.kind === "app_draft" && message.body?.slug === slug && !message.pending) return message;
  }
  return null;
}

/**
 * The draft card the preview loads again from: the newest for its app in its chat, when that's another card than the
 * one it shows (the Builder saved the draft again); null while it shows the newest, or once it's published.
 * @param {ReturnType<typeof previewOf> | null} preview
 * @param {Array<object>} messages its chat's messages
 */
export function previewRefresh(preview, messages) {
  if (!preview || preview.published != null) return null;
  const newest = newestDraftCard(messages, preview.slug);
  return newest && String(newest.id) !== preview.cardId ? newest : null;
}

/**
 * What the bar over the app on show says and offers: nothing unless it's the preview's app (`shown` its slug); the
 * Ask for changes field only in the preview's own chat (where the Builder hears it) and only while nothing works there;
 * Stop while the Builder works for the person there, with the step it's on; Publish until it's published.
 * @param {{ preview: ReturnType<typeof previewOf> | null, shown: string, here: string,
 *   light: { working: boolean, mine: boolean, status: string, done?: number, total?: number } }} now
 */
export function previewBar({ preview, shown, here, light }) {
  if (!preview || !shown || preview.slug !== shown) return { show: false };
  const published = preview.published != null;
  const working = !published && Boolean(light?.working);
  const progress = working && light.total ? `${light.done} of ${light.total}` : "";
  return {
    show: true,
    published,
    line: published ? `Published as version ${preview.published}` : "Practice data",
    canAsk: !published && !working && String(here) === preview.chatId,
    elsewhere: !published && String(here) !== preview.chatId,
    working,
    canStop: working && Boolean(light.mine),
    status: working ? [light.status || "Working on it…", progress].filter(Boolean).join(" · ") : "",
    canPublish: !published && !working
  };
}

/** The words asked for, as sent: trimmed, "" for nothing. */
export const askedText = (text) => String(text || "").trim();

/**
 * Whether the home's owners and admins are asked to keep a just-published app as a bubble for everyone: they may (the
 * server's canManage), and it isn't already one of the home's pins.
 * @param {{ canManage?: boolean, pins?: Array<string | number>, apps?: Array<{ id: string | number, slug: string }> }} home appsApi.list's
 * @param {string} slug
 */
export function pinOffer({ canManage = false, pins = [], apps = [] }, slug) {
  const app = apps.find((each) => each.slug === slug);
  if (!canManage || !app || pins.map(String).includes(String(app.id))) return null;
  return { id: String(app.id), pins: pins.map(String) };
}
