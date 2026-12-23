import { provide } from "vue";
import { OPEN_TARGET_KEY, actOnNudge, moveWords, openTarget } from "./openTarget.js";
import { chatTitle } from "./chatView.js";
import { closestElement } from "@/browser.js";

/**
 * The shell's part that opens what Mercbot was asked to open (go_to, show_card; plan items 19 and 37; openTarget.js):
 * the Open chips on his lines (MercbotOpenChip.vue, given `open` here), in either mode, and his nudges, which act in
 * amazing mode on the page still showing the chat asked from, its composer empty and unfocused; a place he takes the
 * person to is announced first ("Going to …", Stay here: useAmazingShell.js announceMove).
 * @param {{
 *   amazing: import("vue").Ref<boolean>,
 *   ways: Omit<import("./openTarget.js").OpenWays, "amazing" | "currentChatId" | "openApp">,
 *   openBotApp: (app: { id: string, slug: string, name: string }) => unknown,
 *   reportFailure: import("../../types.js").ReportFailure,
 *   currentChatId: () => string,
 *   chats: import("vue").Ref<object[]>,
 *   me: import("vue").ComputedRef<string>,
 *   team: { botById: (botId: string) => { name: string } | null, people: import("vue").Ref<object[] | null> },
 *   homes: import("vue").Ref<object[] | null>,
 *   messagesByChat: import("vue").Ref<Record<string, object[]>>,
 *   draft: import("vue").Ref<string>,
 *   announceMove: (place: string, go: () => unknown) => void
 * }} options `ways` the shell's own ways of opening things; `openBotApp` the one way an app opens (D-202)
 */
export function useOpenTarget({ amazing, ways, openBotApp, reportFailure, currentChatId, chats, me, team, homes, messagesByChat, draft, announceMove }) {
  // An app by its address (go_to's): that one app asked for by its slug (GET /apps/:slug, 404 for one the home hasn't,
  // and finding an id too, which go_to's address never means), as a page's doorway asks; the home's whole list never is.
  async function openApp(slug) {
    try {
      const { appsApi } = await import("../apps/appsApi.js");
      const found = await appsApi.get(slug).catch((error) => (error?.status === 404 ? null : Promise.reject(error)));
      if (found?.app?.slug === slug) return openBotApp(found.app);
      reportFailure("That app isn't in this home any more.");
    } catch (error) {
      reportFailure("That app didn't open. Try again.", error);
    }
    return undefined;
  }
  const open = (asked) => openTarget(asked, { ...ways, openApp, amazing: amazing.value, currentChatId });
  provide(OPEN_TARGET_KEY, { open });

  const names = {
    chatTitle: (chatId) => {
      const chat = chats.value.find((each) => String(each.id) === chatId);
      return chat ? chatTitle(chat, me.value) : "";
    },
    botName: (botId) => team.botById(botId)?.name || "",
    personName: (userId) => (team.people.value || []).find((person) => String(person.id) === userId)?.name || "",
    homeName: (slug) => (homes.value || []).find((home) => home.slug === slug)?.name || ""
  };
  /** Where he goes, in his line's words once the page has the line (`line`, its id), else as the page names it. */
  function words(asked, line) {
    const said = (messagesByChat.value[currentChatId()] || []).find((message) => message.body?.line === line);
    return moveWords(asked, names, said?.body?.text || "");
  }
  // The composer in focus: the person is about to type, so nothing moves under them.
  // readable-check: allow method-probe - platform object: there is no page outside a browser
  const composerFocused = () => typeof document !== "undefined" && Boolean(closestElement(document.activeElement, ".mb-composer"));

  /** A nudge for this home (useChatEvents.js), acted on by the nudge rule (openTarget.js actOnNudge). */
  function onNudge(news) {
    return actOnNudge(news, {
      amazing: amazing.value,
      currentChatId,
      typing: () => Boolean(String(draft.value || "").trim()) || composerFocused(),
      open,
      announce: announceMove,
      words
    });
  }
  return { open, onNudge };
}
