import { BRAND_ORANGE } from "@/theme/palettes.js";
import { morphFrom } from "./morph.js";

// The stage (amazing mode, P9): one surface over the chat for whatever is too big for a card (a page, the computer's
// live view, BotApp Center, My data and a table, the file browser). It grows from where it was tapped (a bubble, a
// tile, the room's screen) and shrinks back there as it's put away, one move of the shared transition kit (morph.js),
// and Mercbot rides in its corner, a tap on him asking about what's on it (MercbotStage.vue).

/** Where the shell moves the computer's live view as it goes full on the stage (MercbotStageHost.vue draws it). */
export const STAGE_SCREEN = "#mb-stage-screen";

/**
 * The live view's Teleport (MercbotShell.vue, `v-bind`): onto the stage while it's full there (`staged`), else drawn where
 * it is. A Teleport finds its place as it's drawn and again only when its `to` changes; the shell is drawn before it's on
 * the page, and the stage draws its place only once it comes out, so `to` names the stage's place only while staged: as
 * Watch puts the view on the stage, the place is found then, the stage having come out in the same update (it's drawn
 * before the Teleport). With one `to` throughout, the view had nowhere to go and the page threw (J7, 21 Dec 2026).
 * @param {boolean} staged
 */
export function stageScreenTeleport(staged) {
  return { to: staged ? STAGE_SCREEN : "body", disabled: !staged };
}

/** What can be on the stage, and what it's called there. */
export const STAGE_SCREENS = Object.freeze({
  page: "Page",
  live: "The computer",
  apps: "BotApp Center",
  data: "My data",
  files: "Files",
  app: "The app"
});

/** Mercbot as he rides in the stage's corner: his own cloud, in his orange (its bar's, or an app's header on it). */
export const stageMercbot = () => ({ id: "mercbot", name: "Mercbot", color: BRAND_ORANGE, shape: "mercbot" });

/**
 * The key the shell gives Mercbot's tap in the header of an app on the stage under (useAmazingStage.js), which asks him
 * about what's on the stage, as his corner on the stage's bar does: () => void.
 */
export const STAGE_ASK_KEY = Symbol("mercbot.stage-ask");

/** No stage to ask about (Classic): Mercbot's tap there does nothing. */
export const NO_STAGE_ASK = () => {};

/**
 * The stage's title: what's on it by its own name (a page's, a table's), else by the kind of screen it is.
 * @param {string} screen one of STAGE_SCREENS
 * @param {string} [title]
 */
export function stageTitle(screen, title = "") {
  return title || STAGE_SCREENS[screen] || "";
}

/**
 * What a tap on Mercbot in the stage's corner asks: the screen and title on the stage, the line the composer starts
 * with ("About BotApp Center: ") and the button's name.
 * @param {string} screen
 * @param {string} [title]
 */
export function stageAsk(screen, title = "") {
  const named = stageTitle(screen, title);
  return { screen, title, line: `About ${named}: `, label: `Ask Mercbot about ${named}` };
}

/**
 * The stage coming out: it grows from `fromRect`, where it was tapped, into its place, fading in as it comes; null when
 * it doesn't play (nowhere to grow from, a hidden tab).
 * @param {{ left: number, top: number, width: number, height: number } | null | undefined} fromRect
 * @param {Element | null | undefined} element
 */
export function growStage(fromRect, element) {
  return morphFrom(fromRect, element, { kind: "place", growLast: false, shrinkFirst: false, fade: true });
}

/**
 * The stage being put away: the same move played backwards, so it shrinks into where it grew from, fading out; null
 * when it doesn't play, and it goes at once.
 * @param {{ left: number, top: number, width: number, height: number } | null | undefined} fromRect
 * @param {Element | null | undefined} element
 */
export function shrinkStage(fromRect, element) {
  const move = growStage(fromRect, element);
  move?.reverse();
  return move;
}

/**
 * The address as a screen on the stage reads it (AppsTable its table, from the route's params): the shell's own, with
 * what the stage opened it on over it, so the screen works unchanged on the stage without the address changing.
 * @param {{ params?: object, query?: object }} route
 * @param {{ params?: object, query?: object }} [over]
 */
export function stageRoute(route, over = {}) {
  return { ...route, params: { ...route.params, ...over.params }, query: { ...route.query, ...over.query } };
}

/**
 * What the stage gives what's on it (MercbotStageHost.vue): `on`, whether it's on the stage, and `open(screen)`, which
 * puts another screen on the stage in its place (BotApp Center's My data opening a table), so a screen that would go to
 * another address stays on the stage and the chat's address stays as it is.
 * @typedef {{ on: boolean, open: (screen: object) => void }} StageHost
 */

/** The key the stage gives it under. */
export const STAGE_KEY = Symbol("mercbot.stage");

/** Off the stage: the screen goes to its address as before. @type {StageHost} */
export const NO_STAGE = Object.freeze({ on: false, open: () => {} });

/**
 * A table of My data as a screen on the stage (AppsTable, which reads its table from the address's `table`).
 * @param {{ key: string, label?: string }} table
 */
export function tableOnStage(table) {
  return { kind: "data", title: table.label || "", params: { table: table.key } };
}

/**
 * The file browser on the stage at a chat's folder (FileBrowser's `chat`, the chat's row), or the home's with none.
 * @param {{ id: string | number } | null} chat
 */
export function filesOnStage(chat) {
  return { kind: "files", key: `files:${chat ? chat.id : ""}`, props: { chat } };
}

/** What a tap is on, as the stage grows from it: a button, a link, a tile, a menu's item. */
export const TAPPED_CONTROL = "button, a, [role='button'], [role='menuitem'], [tabindex]";

/**
 * Where a tap was, as the stage grows from it (getBoundingClientRect's box), or null with none: the tapped control
 * (TAPPED_CONTROL), so a screen opened from a menu tile or a drawn thing grows from it.
 * @param {Element | null} control
 */
export function tappedBox(control) {
  if (!control) return null;
  const { left, top, width, height } = control.getBoundingClientRect();
  return { left, top, width, height };
}
