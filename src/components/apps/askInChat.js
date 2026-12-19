import { chatsApi } from "@/components/mercbot/chatsApi.js";
import { currentHome } from "@/components/mercbot/homeApi.js";
import { sendFromOutside } from "@/components/mercbot/sendFromOutside.js";
import { saveDraft, startDraft } from "@/components/mercbot/useDrafts.js";
import { embedMode } from "./appEmbed.js";
import { useOpenApps } from "./useOpenApps.js";

/**
 * Brings the home's chat page (usePaths().page("/")) to the front at `query`: an app on show goes back to the bar, so
 * the chat isn't left behind it, and the shell puts the focus in its message box. In an app's frame the page around
 * it does that as it takes the address (useAppDock's `go`): the open apps are the page's.
 */
async function toChats(router, page, query) {
  if (!embedMode({ search: globalThis.window?.location?.search || "" }).mode) useOpenApps(currentHome()).hide();
  await router.push({ path: page, query });
}

/**
 * Opens a chat on the home's chat page with a first line ready to finish and send; with `keep`, a message the person
 * had begun there stays instead.
 */
async function openWithLine(router, page, chat, line, keep = false) {
  (keep ? startDraft : saveDraft)(String(chat.id), line);
  await toChats(router, page, { chat: String(chat.id) });
}

/**
 * A view's Ask: the person's direct chat with the view's bot (made on first use), with a first line. When that chat
 * can't be read here, the shell opens it by the bot (?bot=) and says what went wrong there, without the line. Create an
 * app's, with `makingApps`, is the person's Making apps chat with the Builder instead (made on first use), as a Builder
 * that is the home's main bot makes apps there alone (the owner, 19 Dec 2026).
 * @param {import("vue-router").Router} router
 * @param {{ chat: string, botId: string, line: string, keep?: boolean, makingApps?: boolean }} where `chat` is the home's
 *   chat page, from usePaths().page("/"); `keep`: a message already begun in that chat stays (Create an app's, D-235).
 */
export async function askInChat(router, { chat, botId, line, keep = false, makingApps = false }) {
  let direct = null;
  try {
    direct = (await (makingApps ? chatsApi.makingApps(botId) : chatsApi.direct(botId))).chat;
  } catch {
    await toChats(router, chat, { bot: String(botId) });
    return;
  }
  await openWithLine(router, chat, direct, line, keep);
}

/**
 * Ask Builder (D-41): the app's chat with the Builder, which every home has (D-169), made the first time anyone asks,
 * with a first line. With `send`, the line is a complete request, sent as the chat opens (Explore the differences,
 * D-162), not left to finish. A refusal (an app that isn't there, 404) is the caller's to explain.
 * @param {import("vue-router").Router} router
 * @param {{ chat: string, appSlug: string, line: string, send?: boolean }} where `chat` is the home's chat page.
 */
export async function askBuilder(router, { chat, appSlug, line, send = false }) {
  const { chat: appChat } = await chatsApi.appChat(appSlug);
  if (!send) {
    await openWithLine(router, chat, appChat, line);
    return;
  }
  sendFromOutside(appChat.id, line);
  await toChats(router, chat, { chat: String(appChat.id) });
}

/**
 * Ask Builder's first line (D-41): where the person is asking about, in their words, the app's and the screen's names
 * and a pointed-at part's kind and label (`part`), or what the details panel asks about (`about`); never the app's
 * address, a screen's key or a part's place in the screen.
 * @param {{ app: string, screen: string, part?: { type: string, label?: string } | null, about?: string }} where
 */
export function builderLine({ app, screen, part = null, about = "" }) {
  const named = `About the app "${app}", `;
  if (about) return `${named}${about}`;
  if (!part) return `${named}its ${screen} screen: `;
  return `${named}the ${part.type}${part.label ? ` "${part.label}"` : ""} on its ${screen} screen: `;
}
