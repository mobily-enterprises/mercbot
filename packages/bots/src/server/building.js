// Making an app (D-324, the owner, 21 Dec 2026): while a chat is making an app, it keeps its whole history, never
// summarised, up to BUILDING_HISTORY_TOKENS, so the Builder still has the app it wrote. A Builder's own turn making apps
// (a Making apps chat, a Builder of its own's chat, an app's chat) sets `conversations.building_until` to
// BUILDING_QUIET_MINUTES ahead, and each such turn moves it on; it ends when the person answers "Yes, we're done" on the
// card that follows each publish (makingApps.js published), or when the chat stays quiet past it, when a provider's
// cache is cold anyway (D-274: warm at 15.8 minutes, cold at 20.4). The next turn then summarises the build once.

/** How long a chat stays making an app after its last building turn. */
export const BUILDING_QUIET_MINUTES = 20;

/** The most history a reply reads while its chat makes an app (JSKIT's own trimming inside a reply starts here too). */
export const BUILDING_HISTORY_TOKENS = 700000;

/**
 * The most a step may write while its chat makes an app (thinking included), where every other reply's step stops at
 * JSKIT's 32,000 (the owner, 21 Dec 2026): designing a screen can think past that before its first tool call (chat 180).
 * DeepInfra serves DeepSeek V4.1 Flash with up to 1,048,576 (its model listing) and accepted 200,000 when asked.
 */
export const BUILDING_OUTPUT_TOKENS = 128000;

/** The card's question after a publish, and the answer that ends making the app. */
export const BUILDING_DONE = Object.freeze({
  purpose: "building-done",
  question: "Are you done making this app?",
  yes: "Yes, we're done",
  no: "No, keep going"
});

/** When a chat making an app stops, if nothing happens before: BUILDING_QUIET_MINUTES from `now`. */
export const buildingUntil = (now = Date.now()) => new Date(now + BUILDING_QUIET_MINUTES * 60 * 1000).toISOString();

/** Whether a chat row (`building_until`) is making an app at `now`. */
export const isBuilding = (chat, now = Date.now()) =>
  Boolean(chat?.building_until) && new Date(chat.building_until).getTime() > now;

/**
 * Whether a turn makes apps: the Builder's own turn (a person's, or a round of their goal; never a routine's or the
 * reply to a card just answered) where it builds (botTurns.js buildsApps) or in an app's chat.
 * @param {{ personsTurn: boolean, routineRun: boolean, afterCard: boolean, isBuilder: boolean, builds: boolean, chat?: { app_id?: string | null } | null }} turn
 */
export const makesApps = ({ personsTurn, routineRun, afterCard, isBuilder, builds, chat }) =>
  Boolean(personsTurn && !routineRun && !afterCard && isBuilder && (builds || chat?.app_id));
