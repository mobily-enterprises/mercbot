import { addSignOutStep } from "@jskit-ai/auth-web/client/runtime/useSignOut";

// The phone app's Live Activity for a long piece of a bot's work (iOS's Lock Screen and Dynamic Island): once a bot has
// worked in a chat for a minute, the chat's name and the bot's step show there, follow each new step, and end with the
// work. To a person who hides message text (Your account → Notifications, Show message text) the Lock Screen shows only the
// chat's name and that it's working, as their notifications show only who they're from. Signing out ends every one,
// its last words naming no chat. JSKIT's mobile.liveActivities does it, configured by the main client provider; on the
// web and on Android there is none and these do nothing.

/** How long a bot works in a chat before its work shows as a Live Activity. */
export const LONG_WORK_MS = 60_000;
/** The step a person who hides message text sees. */
const HIDDEN_STEP = "Working…";

const layout = Object.freeze({
  type: "container",
  direction: "vertical",
  children: [
    { type: "text", content: "{{title}}", fontSize: 16, fontWeight: "bold" },
    { type: "text", content: "{{step}}", fontSize: 14 }
  ]
});

const dynamicIslandLayout = Object.freeze({
  expanded: { center: { type: "text", content: "{{title}}" }, bottom: { type: "text", content: "{{step}}" } },
  compactLeading: { type: "text", content: "Mercbot" },
  compactTrailing: { type: "text", content: "…" },
  minimal: { type: "text", content: "…" }
});

// readable-check: allow module-state - shared resource: the page's Live Activities and the chats' work they follow
let activities = null;
// readable-check: allow module-state - shared resource: each working chat's start and its activity, by chat id
const following = new Map();
// readable-check: allow module-state - shared resource: the look under way, which the next one waits for
let looking = Promise.resolve();
// readable-check: allow module-state - shared resource: the sign-out step this page added, released when the activities change
let releaseSignOut = () => {};
/** What an activity ended at sign-out says, on a Lock Screen the next person may see. */
const SIGNED_OUT = Object.freeze({ title: "Mercbot", step: "Signed out" });

/**
 * Takes the app's Live Activities (JSKIT's mobile.liveActivities), inside a phone app only, and ends every activity a
 * page before this one left running (the app restarted, or its web bundle was updated live): this page follows none of
 * them, so nothing else would. The first look waits for them to end.
 */
export function configurePhoneActivities(liveActivities) {
  activities = liveActivities?.available ? liveActivities : null;
  following.clear();
  if (activities) looking = endLeftOver(activities).catch(() => {});
  releaseSignOut();
  releaseSignOut = activities ? addSignOutStep(endAtSignOut) : () => {};
}

/**
 * The sign-out step, after the look under way: every running activity ends, saying only that Mercbot signed out, and
 * none is followed. One the phone refuses doesn't stop the sign-out, and is logged.
 */
function endAtSignOut() {
  const ending = looking.then(async () => {
    following.clear();
    if (!activities) return;
    for (const running of await activities.list()) await activities.end(running.id, SIGNED_OUT, { dismissal: "immediate" });
  });
  looking = ending.catch((error) => console.warn("The phone's Live Activities couldn't be ended at sign-out.", error));
  return looking;
}

async function endLeftOver(liveActivities) {
  for (const left of await liveActivities.list()) {
    await liveActivities.end(left.id, { title: left.data?.title || "A chat", step: "Done" });
  }
}

/**
 * Follows the chats' work: `work` is each working chat's step by chat id, `titleOf(chatId)` its name and `now` the
 * time. A chat at work for LONG_WORK_MS gets its activity, which follows its step and ends with its work.
 * `textShown()` says whether the person shows message text, asked as an activity starts. One look at a time, each after
 * the one before has finished: the shell looks as a step changes and every 15 s, and two looks at once would start a
 * chat's activity twice, or miss the end of work that ended while its activity was starting, leaving an activity on
 * the Lock Screen that nothing ends.
 * @param {{ work: Record<string, string>, titleOf: (chatId: string) => string, now: number, textShown?: () => Promise<boolean> }} state
 */
export function followChatWork(state) {
  const look = looking.then(() => follow(state));
  looking = look.catch(() => {});
  return look;
}

async function follow({ work, titleOf, now, textShown = async () => true }) {
  if (!activities) return;
  for (const [chatId, followed] of following) {
    if (work[chatId]) continue;
    following.delete(chatId);
    if (followed.id) await activities.end(followed.id, { title: followed.title, step: "Done" });
  }
  for (const [chatId, step] of Object.entries(work)) {
    if (!step) continue;
    const followed = following.get(chatId) ?? { since: now, id: "", title: titleOf(chatId) || "A chat", step: "" };
    following.set(chatId, followed);
    if (!followed.id && now - followed.since >= LONG_WORK_MS && (await activities.supported())) {
      followed.hidden = !(await textShown().catch(() => false));
      followed.step = step;
      const shown = followed.hidden ? HIDDEN_STEP : step;
      followed.id = await activities.start({ layout, dynamicIslandLayout, data: { title: followed.title, step: shown } });
    } else if (followed.id && !followed.hidden && followed.step !== step) {
      followed.step = step;
      await activities.update(followed.id, { title: followed.title, step });
    }
  }
}
