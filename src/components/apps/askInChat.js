import { chatsApi } from "@/components/mercbot/chatsApi.js";
import { saveDraft, startDraft } from "@/components/mercbot/useDrafts.js";

/**
 * Opens a chat on the home's chat page (usePaths().page("/")) with a first line ready to finish and send; with `keep`,
 * a message the person had begun there stays instead.
 */
async function openWithLine(router, page, chat, line, keep = false) {
  (keep ? startDraft : saveDraft)(String(chat.id), line);
  await router.push({ path: page, query: { chat: String(chat.id) } });
}

/**
 * A view's Ask: the person's direct chat with the view's bot (made on first use), with a first line. When that chat
 * can't be read here, the shell opens it by the bot (?bot=) and says what went wrong there, without the line.
 * @param {import("vue-router").Router} router
 * @param {{ chat: string, botId: string, line: string, keep?: boolean }} where `chat` is the home's chat page, from
 *   usePaths().page("/"); `keep`: a message already begun in that chat stays (Create an app's, D-235).
 */
export async function askInChat(router, { chat, botId, line, keep = false }) {
  let direct = null;
  try {
    direct = (await chatsApi.direct(botId)).chat;
  } catch {
    await router.push({ path: chat, query: { bot: String(botId) } });
    return;
  }
  await openWithLine(router, chat, direct, line, keep);
}

/**
 * Ask Builder (D-41): the app's chat with the Builder, which every home has (D-169), made the first time anyone asks,
 * with a first line. A refusal (an app that isn't there, 404) is the caller's to explain.
 * @param {import("vue-router").Router} router
 * @param {{ chat: string, appSlug: string, line: string }} where `chat` is the home's chat page.
 */
export async function askBuilder(router, { chat, appSlug, line }) {
  const { chat: appChat } = await chatsApi.appChat(appSlug);
  await openWithLine(router, chat, appChat, line);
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
