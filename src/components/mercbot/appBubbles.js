import { onBeforeUnmount, onMounted, ref, watch } from "vue";

// Your apps as bubbles (amazing mode, P8, plan item 24): the apps that float over the chat, and what each one's card
// offers (MercbotAppBubbles.vue, MercbotAppCard.vue). Decided (21 Dec 2026): the bubbles are the home's pinned apps
// (the same pins as Classic's sidebar, set by its owners and admins), the apps this person has open on this device
// (useOpenApps.js, a ring round each) and their own drafts not published yet (a dashed ring); every other app lives in
// BotApp Center, behind the "+" bubble. At most six float; the rest are behind a "more" bubble, which opens the apps
// card. The bubbles are only a way to the one app runtime the shell already has: tapping one opens or shows the app the
// one way an app opens (D-202), on the stage.

/** How many bubbles float before the rest go behind "more" (plan-review gap 10: 15 apps don't fit a column). */
export const BUBBLES_SHOWN = 6;

/** How long a finger holds a bubble for its card, in ms (as the bar of open apps holds for its menu). */
export const HOLD_MS = 500;

/** How long after the composer loses the focus the bubbles come back, in ms (P8: "back 1 s after typing stops"). */
export const UNFOLD_MS = 1000;

/** The gap between a phone's row of bubbles and the chat's dock under it, in px. */
export const ROW_GAP = 12;

/** The chat's dock (MercbotChatPanel.vue): the composer and whatever stacks over it, a notice or a banner. */
const CHAT_DOCK = ".mb-chat__dock";

/**
 * How high a phone's row of bubbles sits (its `bottom`, in px): just above the chat's dock, so it never covers the
 * composer or a notice over it ("This room is public.", its Got it). `box` is the row's containing block, `dock` the
 * chat's dock, each as getBoundingClientRect has it.
 * @param {{ bottom: number }} box
 * @param {{ top: number }} dock
 */
export function rowLift(box, dock) {
  return Math.max(0, Math.ceil(box.bottom - dock.top)) + ROW_GAP;
}

/**
 * A phone's row's `bottom` (rowLift) while `on()`, measured again as the dock or the row's containing block changes
 * size (a notice comes or goes, the keyboard comes up) and as the window does; null while off (a computer's column keeps
 * its place over the composer) or with no chat's dock on the page.
 * @param {import("vue").Ref<{ offsetParent?: Element | null } | null>} row the row's element
 * @param {() => boolean} on
 */
export function useDockLift(row, on) {
  const lift = ref(null);
  let sizes = null;
  let watched = [];
  function measure() {
    const box = on() ? row.value?.offsetParent || null : null;
    const dock = box?.querySelector(CHAT_DOCK) || null;
    const now = box && dock ? [box, dock] : [];
    if (sizes && (now.length !== watched.length || now.some((element, at) => element !== watched[at]))) {
      sizes.disconnect();
      now.forEach((element) => sizes.observe(element));
      watched = now;
    }
    lift.value = now.length ? rowLift(box.getBoundingClientRect(), dock.getBoundingClientRect()) : null;
  }
  onMounted(() => {
    sizes = new ResizeObserver(measure);
    window.addEventListener("resize", measure);
    measure();
  });
  watch(on, measure, { flush: "post" });
  onBeforeUnmount(() => {
    sizes?.disconnect();
    window.removeEventListener("resize", measure);
  });
  return lift;
}

/**
 * Whether `app` (a row of the home's apps) is a draft of this person's not published yet: an app, never a view, with a
 * draft and no live version, made by them. A draft the Builder made doesn't record who asked for it: one whose maker
 * isn't known floats for everyone who can see it in BotApp Center, never one known to be someone else's.
 * @param {{ kind?: string, liveVersionId?: string | null, draftVersionId?: string | null, madeByUserId?: string | null }} app
 * @param {string} me
 */
export function isOwnDraft(app, me) {
  if (app.kind === "view" || app.liveVersionId || !app.draftVersionId) return false;
  return !app.madeByUserId || String(app.madeByUserId) === String(me);
}

/**
 * Each bubble's look and what it is: its app's slug, name, picture and colour, whether it's pinned, open (a ring),
 * the one on show, a draft (a dashed ring) or has an update (a sparkle), and the words it's read as.
 * @param {object} app the app's row, or its open entry when the home's apps aren't read yet
 * @param {{ pinned: boolean, open: boolean, active: boolean, draft: boolean }} marks
 */
function bubbleOf(app, { pinned, open, active, draft }) {
  const update = Boolean(app.templateUpdate);
  const said = [open ? "open" : "", draft ? "your draft" : "", update ? "has an update" : ""].filter(Boolean);
  return {
    key: app.slug,
    slug: app.slug,
    id: app.id ?? null,
    name: app.name || app.slug,
    icon: app.icon || "apps",
    color: app.color || "secondary",
    picture: app.picture || null,
    pinned,
    open,
    active,
    draft,
    update,
    label: [app.name || app.slug, ...said].join(", "),
    app
  };
}

/**
 * The bubbles, in the order they float: the home's pinned apps in their pin order, then the apps open on this device in
 * the order they were opened, then the person's own drafts by name; each app once. The first BUBBLES_SHOWN float
 * (`shown`) and the rest are behind "more" (`more`); the app on show always floats, taking the last place when it would
 * be behind "more", so the stage always has a bubble to shrink back into.
 * @param {{ apps?: object[], pins?: string[], open?: Array<{ slug: string }>, active?: string, me?: string }} home
 *   `apps` the home's apps as read (appsApi.list), `pins` its pinned apps' ids, `open` this device's open apps
 *   (useOpenApps' state.apps), `active` the slug of the one on show
 */
export function appBubbles({ apps = [], pins = [], open = [], active = "", me = "" }) {
  const byId = new Map(apps.map((app) => [String(app.id), app]));
  const bySlug = new Map(apps.map((app) => [app.slug, app]));
  const opened = new Set(open.map((each) => each.slug));
  const pinnedApps = pins.map((id) => byId.get(String(id))).filter(Boolean);
  const pinnedSlugs = new Set(pinnedApps.map((app) => app.slug));
  const all = [];
  const seen = new Set();
  const add = (app, marks) => {
    if (seen.has(app.slug)) return;
    seen.add(app.slug);
    all.push(bubbleOf(app, { ...marks, active: Boolean(active) && app.slug === active }));
  };
  for (const app of pinnedApps) add(app, { pinned: true, open: opened.has(app.slug), draft: isOwnDraft(app, me) });
  // An open app the home's list doesn't have yet (not read yet, or made since) floats with the look it was opened with.
  for (const entry of open) {
    const app = bySlug.get(entry.slug);
    add(app ? { ...entry, ...app } : entry, { pinned: pinnedSlugs.has(entry.slug), open: true, draft: Boolean(app) && isOwnDraft(app, me) });
  }
  const drafts = apps.filter((app) => isOwnDraft(app, me)).sort((one, other) => String(one.name).localeCompare(String(other.name)));
  for (const app of drafts) add(app, { pinned: false, open: false, draft: true });

  const shown = all.slice(0, BUBBLES_SHOWN);
  const onShow = all.findIndex((bubble) => bubble.active);
  if (onShow >= BUBBLES_SHOWN) shown[BUBBLES_SHOWN - 1] = all[onShow];
  const floating = new Set(shown.map((bubble) => bubble.slug));
  return { shown, more: all.filter((bubble) => !floating.has(bubble.slug)), all };
}

/**
 * What an app's card offers (MercbotAppCard.vue), in order, each the existing action of BotApp Center's tile menu and its
 * bar of open apps: Rename, Picture, Keep as a bubble (the home's pin, for everyone), Update (its template's update),
 * Keep beside the chats (a computer's), Close (open on this device), Remove, Details. Renaming, pinning, updating and
 * removing are the home's owners' and admins' (`canManage`), as BotApp Center has them; a view is never renamed or
 * removed here, as there.
 * @param {{ kind?: string }} app the app's row
 * @param {{ canManage: boolean, pinned: boolean, open: boolean, update: boolean, computer: boolean }} marks
 * @returns {Array<{ id: string, title: string, icon: string, destructive?: boolean }>}
 */
export function appCardActions(app, { canManage, pinned, open, update, computer }) {
  const anApp = app.kind !== "view";
  return [
    canManage && anApp ? { id: "rename", title: "Rename", icon: "$edit" } : null,
    { id: "picture", title: "Picture", icon: "$photoCameraFilled" },
    canManage ? { id: "pin", title: pinned ? "Stop keeping it as a bubble" : "Keep as a bubble", icon: pinned ? "$keepOff" : "$keepFilled" } : null,
    canManage && update ? { id: "update", title: "Update", icon: "$sync" } : null,
    computer ? { id: "beside", title: "Keep beside the chats", icon: "$sideNavigation" } : null,
    open ? { id: "close", title: "Close the app", icon: "$close" } : null,
    canManage && anApp ? { id: "remove", title: "Remove", icon: "$archive", destructive: true } : null,
    { id: "details", title: "Details", icon: "$info" }
  ].filter(Boolean);
}

/**
 * An app's details on its card, one line each, as BotApp Center's tile says them: what it is and who sees it, whether it
 * has a draft or was never published, whether it came from a BotApp and still follows it, and when it last changed.
 * @param {{ kind?: string, visibility?: string, draftVersionId?: string | null, liveVersionId?: string | null,
 *   templateKey?: string | null, forked?: boolean, templateUpdate?: unknown, updatedAt?: string }} app
 * @param {number} [now]
 */
export function appFacts(app, now = Date.now()) {
  const facts = [app.kind === "view" ? "A view" : app.visibility === "public" ? "Public: anyone with its address can use it" : "Internal: for the people in this home"];
  if (app.kind !== "view" && !app.liveVersionId) facts.push("Not published yet");
  else if (app.draftVersionId) facts.push("Has a draft not published yet");
  if (app.templateKey) facts.push(app.forked ? "Made from a BotApp, changed since" : "Made from a BotApp");
  if (app.templateUpdate) facts.push("Has an update");
  if (app.updatedAt) facts.push(changedText(app.updatedAt, now));
  return facts;
}

/** When it last changed, as BotApp Center's tiles say it. */
function changedText(at, now) {
  const minutes = Math.round((now - new Date(at).getTime()) / 60000);
  if (minutes < 1) return "Changed just now";
  if (minutes < 60) return `Changed ${minutes} min ago`;
  if (minutes < 1440) return `Changed ${Math.round(minutes / 60)} h ago`;
  return `Changed ${new Date(at).toLocaleDateString()}`;
}

/**
 * Update all (D-221), BotApp Center's and the apps card's: the server works in rounds of about 20 seconds, so it's asked
 * again, naming the apps tried, while some are left. Answers what it said: how many took their update (`done`), which
 * couldn't (`stuck`, named, their update still there). An app answered
 * `{ updated: false }` alone was already on its version, or another update had it at that moment: only one that failed
 * (`failed`, or refused with a `problem`) is named. A failed round throws, with what the earlier rounds did on it
 * (`done`), which stays done.
 * @param {(tried: string[]) => Promise<{ results: Array<{ slug: string, name: string, updated?: boolean, failed?: boolean, problem?: string }>, remaining: number }>} updateAll
 */
export async function updateAllApps(updateAll) {
  const results = [];
  try {
    for (;;) {
      const round = await updateAll(results.map((result) => result.slug));
      results.push(...round.results);
      if (!round.remaining || !round.results.length) break;
    }
  } catch (error) {
    error.done = results.filter((result) => result.updated).length;
    throw error;
  }
  const done = results.filter((result) => result.updated).length;
  const stuck = results.filter((result) => result.failed || result.problem).map((result) => result.name);
  return { done, stuck };
}

/**
 * What Update all says once it's done (updateAllApps' answer), in BotApp Center's words; `where` is where each stuck
 * app says why (its card, or BotApp Center's Has updates).
 * @param {{ done: number, stuck: string[] }} answer
 * @param {string} [where]
 */
export function updatedText({ done, stuck }, where = "card") {
  const said = done === 1 ? "1 app is on its new version." : `${done} apps are on their new versions.`;
  const why = `Open each one's ${where} to see why.`;
  if (stuck.length) return done ? `${said} Not updated: ${stuck.join(", ")}. ${why}` : `No app could be updated: ${stuck.join(", ")}. ${why}`;
  return done ? said : "Every app is already on its newest version.";
}
