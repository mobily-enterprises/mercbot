import { accountLine, accountTitle } from "./appsCatalogue.js";
import { chatTitle } from "./chatView.js";
import { waitingMark } from "./waitingMarks.js";

// While you were away (amazing mode, D-322; P21, J15): someone back on this device after 8 hours or more finds, as the
// first thing in Mercbot's own chat, a card summing up what waits for them: up to five rooms by need (cards waiting
// first, then mentions, then the newest news), each its picture and one line, flying there when tapped; "and n quieter
// rooms"; the accounts to sign in to again, the apps with an update they may take, and the routines that failed while
// they were away; Mercbot's welcome-back line; and Mark all seen. The rooms are the waiting model's (waitingMarks.js), so
// a room seen anywhere leaves the card too. Pure, so the rules are tested once; useWhileAway.js keeps it live.

/** How long away counts as away: the card shows after this many hours since the device was last seen. */
export const AWAY_HOURS = 8;
const AWAY_MS = AWAY_HOURS * 60 * 60 * 1000;
/** The rooms the card lists; the rest are counted as quieter ones. */
export const MOST_ROOMS = 5;

/**
 * Whether the person is back after being away: last seen on this device 8 hours or more ago. A device never seen before
 * (`lastSeen` 0) is a first visit, which has its own welcome.
 * @param {number} lastSeen when the device was last seen (ms), 0 for never
 * @param {number} now
 */
export const cameBack = (lastSeen, now) => Number(lastSeen) > 0 && now - Number(lastSeen) >= AWAY_MS;

/**
 * Whether the card shows now: the person is back, in amazing mode, in Mercbot's own chat (amazingPlaces.js "own").
 * Classic never shows it.
 * @param {{ back: boolean, amazing: boolean, place: string }} where
 */
export const showsWhileAway = ({ back, amazing, place }) => Boolean(back && amazing && place === "own");

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** Need, most first: more cards waiting, then more mentions, then the newest news. */
const byNeed = (a, b) => b.waitingCards - a.waitingCards || b.mentions - a.mentions || b.at - a.at || Number(b.chatId) - Number(a.chatId);

/**
 * The rooms with what waits, as the card's rows, by need: `{ chatId, title, scene, mark, line }`. `scene` is "quiet" for
 * a quiet corner (MercbotSceneThumb), "" for the scene its name suggests; `mark` the room's mark (waitingMark); `line`
 * its counts and what waits: "2 mentions · Anna, in Rome trip: can you check the dates?".
 * @param {Array<object>} rooms the waiting model's rooms (waitingRooms)
 * @param {{ chats: Array<object>, me: string }} options
 */
export function roomRows(rooms, { chats, me }) {
  const chatOf = new Map((chats || []).map((chat) => [String(chat.id), chat]));
  return [...(rooms || [])]
    .filter((entry) => chatOf.has(String(entry.chatId)))
    .sort(byNeed)
    .map((entry) => {
      const chat = chatOf.get(String(entry.chatId));
      const counts = [
        ...(entry.waitingCards > 1 ? [`${entry.waitingCards} cards for you`] : []),
        ...(entry.mentions > 0 ? [plural(entry.mentions, "mention")] : [])
      ];
      return {
        chatId: String(entry.chatId),
        title: chatTitle(chat, me),
        scene: chat.directPerson ? "quiet" : "",
        mark: waitingMark(entry),
        line: [...counts, entry.line || "New messages"].join(" · ")
      };
    });
}

/**
 * The accounts the person signs in to again (Connect apps' own rule, appsCatalogue.js accountLine): one that lost its
 * sign-in, or that the app now asks more access of; never someone else's own app's. `{ id, pluginId, line }`.
 * @param {Array<{ id: string, name: string, accounts?: Array<object> }> | null} plugins the home's apps (pluginsApi.installed)
 */
export function accountsToSignInAgain(plugins) {
  return (plugins || []).flatMap((plugin) => (plugin.accounts || [])
    .filter((account) => account.status !== "connected" && accountLine(account, plugin, { homeName: "" }).signIn === "Sign in again")
    .map((account) => ({ id: String(account.id), pluginId: String(plugin.id), line: `${plugin.name} · ${accountTitle(account)}: sign in again` })));
}

/**
 * The apps whose template has an update (Has updates, D-162), for whoever may take it (the home's owners and admins):
 * `{ slug, line }`.
 * @param {{ apps?: Array<{ slug: string, name: string, templateUpdate?: object | null }>, canManage?: boolean } | null} answer
 *   the home's apps (appsApi.list)
 */
export function appUpdates(answer) {
  if (!answer?.canManage) return [];
  return (answer.apps || []).filter((app) => app.templateUpdate).map((app) => ({ slug: app.slug, line: `${app.name} has an update` }));
}

/**
 * The recurring tasks (routines, watches, apps' jobs) that need attention after failing while the person was away (their
 * last run since `since`): `{ id, chatId, line }`, `chatId` the chat it runs in ("" for an app's job).
 * @param {{ tasks?: Array<object> } | null} answer Recurring tasks' list (botsApi.recurringTasks)
 * @param {number} since when the person was last seen (ms)
 */
export function failedRoutines(answer, since) {
  return (answer?.tasks || [])
    .filter((task) => task.state === "failing" && task.lastRunAt && Date.parse(task.lastRunAt) >= since)
    .map((task) => ({
      id: `${task.kind}:${task.id}`,
      chatId: String(task.where?.chatId || ""),
      line: `${task.name}: ${task.why || "Its last runs failed"}`
    }));
}

/**
 * The card's whole content: `{ rooms, quieter, accounts, updates, failed, line, empty }`, `line` Mercbot's welcome back,
 * `empty` when nothing waits anywhere (no card then). A part that couldn't be read (null) is left out.
 * @param {{ rooms: Array<object>, chats: Array<object>, me: string, plugins?: Array<object> | null, apps?: object | null,
 *   tasks?: object | null, since?: number }} parts
 */
export function whileAwaySummary({ rooms, chats, me, plugins = null, apps = null, tasks = null, since = 0 }) {
  const all = roomRows(rooms, { chats, me });
  const shown = all.slice(0, MOST_ROOMS);
  const accounts = accountsToSignInAgain(plugins);
  const updates = appUpdates(apps);
  const failed = failedRoutines(tasks, since);
  return {
    rooms: shown,
    quieter: all.length - shown.length,
    accounts,
    updates,
    failed,
    line: shown.length
      ? `Welcome back! Tap a row to go there, or ask me "what happened in ${shown[0].title}?"`
      : "Welcome back! Here's what changed while you were away.",
    empty: !all.length && !accounts.length && !updates.length && !failed.length
  };
}
