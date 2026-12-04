// The phone app's Live Activity for a long piece of a bot's work (iOS's Lock Screen and Dynamic Island): once a bot has
// worked in a chat for a minute, the chat's name and the bot's step show there, follow each new step, and end with the
// work. JSKIT's mobile.liveActivities does it, configured by the main client provider; on the web and on Android there
// is none and these do nothing.

/** How long a bot works in a chat before its work shows as a Live Activity. */
export const LONG_WORK_MS = 60_000;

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

/** Takes the app's Live Activities (JSKIT's mobile.liveActivities), inside a phone app only. */
export function configurePhoneActivities(liveActivities) {
  activities = liveActivities?.available ? liveActivities : null;
  following.clear();
}

/**
 * Follows the chats' work: `work` is each working chat's step by chat id, `titleOf(chatId)` its name and `now` the
 * time. A chat at work for LONG_WORK_MS gets its activity, which follows its step and ends with its work.
 * @param {{ work: Record<string, string>, titleOf: (chatId: string) => string, now: number }} state
 */
export async function followChatWork({ work, titleOf, now }) {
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
      followed.step = step;
      followed.id = await activities.start({ layout, dynamicIslandLayout, data: { title: followed.title, step } });
    } else if (followed.id && followed.step !== step) {
      followed.step = step;
      await activities.update(followed.id, { title: followed.title, step });
    }
  }
}
