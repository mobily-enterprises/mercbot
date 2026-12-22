import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { saidByServer } from "./accountApi.js";
import { chatsApi } from "./chatsApi.js";
import { openSignIn, pluginsApi } from "./pluginsApi.js";
import { listenForSignIns, signInInThisTab } from "./signInReturn.js";

/**
 * Connect accounts: the catalogue modal, opened straight on one app or one skill, or on
 * the person's apps and skills for Skills, and the explainer before signing in from a chat card, which ends in the same
 * Add account step as Connect accounts (D-110). A sign-in started from a bot's connect card tells the bot, which finishes its
 * task once the app is connected. While the shell is open it answers the sign-in windows that finish (signInReturn.js).
 * `reportFailure` explains a step that failed; `currentChat` is the open chat. `links`: a shared app link
 * (?connect=<app>) opens Connect accounts on that app, as the shell's address does. `chatAddress(chatId)` is the `?chat=`
 * that opens a card's chat again on this page, for a sign-in that takes the tab to come back to: the chat's id in the
 * shell, "1" on an app's page, whose chat it opens (D-147).
 * @param {{
 *   reportFailure: import("../../types.js").ReportFailure,
 *   currentChat: import("vue").Ref<{ id: string } | null>,
 *   links?: boolean,
 *   chatAddress?: (chatId: string) => string
 * }} options
 */
export function useConnectApps({ reportFailure, currentChat, links = true, chatAddress = (chatId) => chatId }) {
  const router = useRouter();
  const paths = usePaths();
  const appsOpen = ref(false);
  const appsSkillId = ref("");
  const appsAppId = ref("");
  /** The page the modal opens on when not on one app or skill: "manage" for Skills, else the catalogue. */
  const appsPage = ref("");
  const explainerOpen = ref(false);
  const explainerPlugin = ref(null);
  // While the explainer's account is added, its Add account step is busy; a refusal (an address the app's server says
  // isn't its, D-265) is said there, the explainer kept open with what was typed.
  const explainerBusy = ref(false);
  const explainerProblem = ref("");
  // Answers the sign-in windows that finish while the shell is open, so they close themselves.
  let stopListening = () => {};
  onMounted(() => {
    stopListening = listenForSignIns();
  });
  onBeforeUnmount(() => stopListening());
  /** The connect card the explainer was opened from, while it waits for its app: { chatId, messageId }. */
  let fromCard = null;

  watch(appsOpen, (open) => {
    if (open) return;
    appsSkillId.value = "";
    appsAppId.value = "";
    appsPage.value = "";
  });

  function openApp(pluginId) {
    appsAppId.value = pluginId;
    appsOpen.value = true;
  }

  function openSkill(skillId) {
    appsSkillId.value = String(skillId);
    appsOpen.value = true;
  }

  /** Skills (Ctrl+Alt+W, the search palette): Your accounts and skills, at Private skills. */
  function openSkills() {
    appsPage.value = "manage";
    appsOpen.value = true;
  }

  // A shared app link (?connect=<app>) opens Connect accounts on that app.
  if (links) {
    const route = useRoute();
    watch(() => route.query.connect, (pluginId) => {
      if (!pluginId) return;
      openApp(String(pluginId));
      const { connect: _app, ...rest } = route.query;
      router.replace({ query: rest });
    }, { immediate: true });
  }

  /** @param {{ id: string, body: { app: string, status?: string } }} card the chat's connect card */
  /** The card a sign-in comes from, while it waits for one, so the bot carries on once it's done. */
  function cardOf(card) {
    return ["waiting", "connecting"].includes(card.body.status) && currentChat.value ? { chatId: currentChat.value.id, messageId: card.id } : null;
  }

  async function explainConnect(card) {
    const appName = card.body.app;
    fromCard = cardOf(card);
    try {
      const { plugins } = await pluginsApi.list();
      explainerPlugin.value = plugins.find((plugin) => plugin.name === appName) || null;
    } catch (error) {
      reportFailure("Couldn't load that app. Try again.", error);
      return;
    }
    // An app that isn't connectable yet opens its page, where asking for it is noted (D-33); so does one connected with
    // API credentials (D-93), where an owner or admin enters them.
    explainerProblem.value = "";
    if (explainerPlugin.value?.soon || explainerPlugin.value?.credentials) openApp(explainerPlugin.value.id);
    else if (explainerPlugin.value) explainerOpen.value = true;
    else appsOpen.value = true;
  }

  /**
   * The Add account step's answer, from the explainer: the account is made, then signed in. The explainer stays open,
   * its step busy, until the account is made; one refused stays open saying why, with the label and address typed.
   */
  async function continueConnect({ plugin, label, address }) {
    if (explainerBusy.value) return;
    explainerBusy.value = true;
    explainerProblem.value = "";
    let made;
    try {
      made = await pluginsApi.addAccount(plugin.id, label, ...(address ? [address] : []));
    } catch (error) {
      explainerProblem.value = saidByServer(error, "Couldn't add the account. Try again.");
      return;
    } finally {
      explainerBusy.value = false;
    }
    explainerOpen.value = false;
    try {
      const { plugins, accountId } = made;
      const added = plugins.find((entry) => entry.id === plugin.id);
      const card = fromCard;
      fromCard = null;
      const told = card && chatsApi.connectFromCard(card.chatId, card.messageId).catch((error) =>
        reportFailure("Your bot won't carry on by itself after you sign in. Ask it once you're connected.", error));
      // A sign-in that takes this tab (on a phone) waits until the bot is told, so leaving doesn't cut that off.
      if (signInInThisTab()) await told;
      openSignIn(paths.page("/connect", { surface: "account" }), added, added.accounts.find((account) => account.id === accountId), router, {
        cardChat: card ? chatAddress(card.chatId) : ""
      });
    } catch (error) {
      reportFailure("Couldn't start the sign-in. Try again.", error);
    }
  }

  /**
   * Amazing mode's one-account card (D-322, connectLine.js): the bot's connect card holds the Add account step itself,
   * so its answer adds the account and signs it in from that card at once, as the explainer's does.
   * @param {object} card the bot's connect card
   * @param {{ plugin: object, label: string, address?: string }} choice
   */
  function connectFromCard(card, choice) {
    if (explainerBusy.value) return Promise.resolve();
    fromCard = cardOf(card);
    return continueConnect(choice);
  }

  return {
    appsOpen, appsSkillId, appsAppId, appsPage, explainerOpen, explainerPlugin, explainerBusy, explainerProblem,
    openApp, openSkill, openSkills, explainConnect, continueConnect, connectFromCard
  };
}
