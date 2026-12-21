import { nextTick, ref } from "vue";

/**
 * Runs a search palette row: opens its chat, a bot's direct chat, a person's card beside the chat, a message, one of the
 * home's apps (`openBotApp`, the one way an app opens, D-202), a connected app, routine or made file, BotApp Center
 * (`openAppsHome`) or Create an app (`startApp`, as BotApp Center's own starts one), or runs its command. A made file found in search opens in its viewer, a page in place of its chat (D-74);
 * each opens over the chat it's in (`chatId`). The help centre opens searched for what was typed when nothing matched.
 * @param {{
 *   selectChat: (chatId: string) => void,
 *   openDirect: (botId: string) => Promise<void>,
 *   openMember: (key: string) => void,
 *   showPage: (page: { path: string, botId: string, chatId?: string | null }) => void,
 *   store: import("../../types.js").ChatMessages,
 *   chatPanel: import("vue").Ref<{ showMessage(id: string): void } | null>,
 *   openApp: (pluginId: string) => void,
 *   openBotApp: (app: { id: string, slug: string, name: string }) => void,
 *   openAppsHome: () => void,
 *   startApp: () => Promise<void>,
 *   openSettings: (section?: string) => void,
 *   openHome: (slug: string) => void,
 *   openHelp: (search?: string) => void,
 *   setTheme: (theme: string) => void,
 *   showDetails: () => void,
 *   actions: Record<string, () => void>,
 *   reportFailure: import("../../types.js").ReportFailure
 * }} options `reportFailure` says when a found message's pages didn't come
 */
export function usePaletteRunner({ selectChat, openDirect, openMember, showPage, store, chatPanel, openApp, openBotApp, openAppsHome, startApp, openSettings, openHome, openHelp, setTheme, showDetails, actions, reportFailure }) {
  const foundFile = ref(null);

  async function openMessage({ chatId, id }) {
    selectChat(String(chatId));
    // A chat opens on its newest page; a message further back brings the pages down to it.
    try {
      await store.loadThrough(String(chatId), id);
    } catch (error) {
      reportFailure("Older messages didn't load.", error);
      return;
    }
    await nextTick();
    chatPanel.value?.showMessage(id);
  }

  async function runPaletteEntry(entry) {
    if (entry.kind === "file" && entry.file.kind === "page" && entry.file.botId) {
      showPage({ path: entry.file.path, botId: entry.file.botId, chatId: entry.file.chatId || null });
      return;
    }
    if (entry.kind === "file") {
      // A view isn't any one chat's: it opens over whatever is showing.
      if (entry.file.chatId) selectChat(String(entry.file.chatId));
      foundFile.value = entry.file;
      return;
    }
    if (entry.kind === "chat") selectChat(entry.chat.id);
    else if (entry.kind === "bot") await openDirect(String(entry.bot.id));
    else if (entry.kind === "person") openMember(`person:${entry.person.id}`);
    else if (entry.kind === "botApp") openBotApp(entry.app);
    else if (entry.kind === "app") openApp(entry.plugin.id);
    else if (entry.kind === "routine") {
      // A routine is in the chat it runs in, in that chat's details.
      if (entry.routine.chatId) selectChat(String(entry.routine.chatId));
      showDetails();
    } else if (entry.kind === "message") await openMessage({ chatId: entry.message.chatId, id: entry.message.id });
    else if (entry.id.startsWith("settings:")) openSettings(entry.id.slice(9));
    else if (entry.id.startsWith("theme:")) setTheme(entry.id.slice(6));
    else if (entry.id.startsWith("home:")) openHome(entry.id.slice(5));
    else if (entry.id === "help") openHelp(entry.search);
    else if (entry.id === "botAppCenter") openAppsHome();
    else if (entry.id === "createApp") await startApp();
    else actions[entry.id]();
  }

  return { foundFile, runPaletteEntry };
}
