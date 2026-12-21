import { ref } from "vue";
import { appsApi } from "../apps/appsApi.js";
import { saidByServer } from "./accountApi.js";
import { botsApi } from "./botsApi.js";
import { joinNames } from "./chatView.js";

/** A suggested bot's template the server wouldn't keep (D-109), said plainly. */
const SUGGESTION_REFUSED = "A suggested bot couldn't be made as it was suggested, so none were added. Describe what you need again for new suggestions.";

/**
 * Add bots (D-109; MercbotNewBotDialog.vue), from Bots' + and the palette. One bot is made on the template chosen (D-98):
 * none for the General helper, or one of the library's or the home's; a bot a person shared (`link`) is added as they
 * made it. It joins the team, and its direct chat with the person, where it has said hello, opens. A library
 * template's app is set up after, published ready to use (D-293), when the dialog asked for it. A ready-made set (D-105) and Suggested bots
 * (D-109) add several bots together: they join the team and make no chats (plan 5.2).
 * @param {{
 *   team: { updateBot: (bot: object) => void, loadBots: () => Promise<void> },
 *   openDirect: (botId: string) => Promise<void>,
 *   notify: (text: string) => void
 * }} options `team` is the shell's (useTeam.js); `openDirect` opens the person's direct chat with a bot (the shell's)
 */
export function useNewBot({ team, openDirect, notify }) {
  const newBotOpen = ref(false);
  const creating = ref(false);
  const createError = ref("");

  // From a link, a new bot starts with its template chosen.
  const newBotTemplate = ref("");
  // The screen Add bots opens on: "start", or "teams" from the welcome chat (D-109).
  const newBotScreen = ref("start");
  function openNewBot(template = "", screen = "start") {
    createError.value = "";
    newBotTemplate.value = template;
    newBotScreen.value = screen;
    newBotOpen.value = true;
  }
  const openTeams = () => openNewBot("", "teams");

  /**
   * The apps the dialog asked for set up after, one at a time: what came of each, in words. Each is published at once
   * (D-293); one the server kept as a draft (it needs the Builder, or its tests fail) is said to be one, and one that
   * wasn't set up says why (the shared rule) and where to add it.
   */
  async function setUpApps(apps) {
    const said = [];
    for (const app of apps) {
      said.push(await appsApi.installTemplate(app.key, false)
        .then((installed) => installed?.published
          ? `The ready-made app ${app.name} is installed and ready in BotApp Center.`
          : `The ready-made app ${app.name} is set up as a draft in BotApp Center for you to review and publish.`)
        .catch((error) => `${saidByServer(error, `The ready-made app ${app.name} couldn't be set up.`)} You can add it from BotApp Center → Get BotApps.`));
    }
    return said;
  }

  /**
   * One bot: it joins the team, and the person's direct chat with it opens on its greeting. A refusal (a template gone,
   * a colour not offered) says why in the server's words; anything else, to try again.
   */
  async function createBot({ link = "", app = null, ...input }) {
    creating.value = true;
    createError.value = "";
    let made = null;
    try {
      ({ bot: made } = await (link ? botsApi.fromTemplate(link) : botsApi.create(input)));
      team.updateBot(made);
      newBotOpen.value = false;
    } catch (error) {
      const fallback = "Your bot couldn't be created. Try again.";
      createError.value = error?.status < 500 ? saidByServer(error, fallback) : fallback;
    } finally {
      creating.value = false;
    }
    if (!made) return;
    await openDirect(String(made.id));
    if (app) for (const words of await setUpApps([app])) notify(words);
  }

  /**
   * Add N bots of a team (D-105): the team's bots chosen.
   * @param {{ teamId: string, templates: string[], apps?: Array<{ key: string, name: string }> }} choice
   */
  async function addTeam({ teamId, templates, apps = [] }) {
    await addTogether(() => botsApi.addTeam(teamId, templates), apps, "The set couldn't be added. Try again.");
  }

  /**
   * Add N bots of a suggestion (D-109): the bots ticked, each new one with its template.
   * @param {{ bots: object[], apps?: Array<{ key: string, name: string }> }} choice
   */
  async function addBots({ bots: chosen, apps = [] }) {
    await addTogether(() => botsApi.addBots({ bots: chosen }), apps, "The bots couldn't be added. Try again.");
  }

  /**
   * Bots made together (addTeam, addBots), answered as { bots, added, skipped }: Bots takes the bots as the server has
   * them, and the person is told who joined, by name, and where they are, with what came of the apps, in one note. No
   * chat opens. Then the apps asked for are set up. A refusal says why: every bot already in the home (409) in the
   * server's words; a suggested template the server wouldn't keep (422) plainly, as its problems name the template's
   * parts, which aren't the person's to put right here; anything else, `failed`.
   */
  async function addTogether(made, apps, failed) {
    creating.value = true;
    createError.value = "";
    let result = null;
    try {
      result = await made();
      if (Array.isArray(result.bots)) for (const bot of result.bots) team.updateBot(bot);
      else team.loadBots();
      newBotOpen.value = false;
    } catch (error) {
      if (error?.code === "bots_template_draft_invalid") createError.value = SUGGESTION_REFUSED;
      else createError.value = error?.status === 409 ? saidByServer(error, failed) : failed;
    } finally {
      creating.value = false;
    }
    if (!result) return;
    const there = result.skipped?.length || 0;
    const added = (result.added || []).map(String);
    const names = Array.isArray(result.bots) ? result.bots.filter((bot) => added.includes(String(bot.id))).map((bot) => bot.name).filter(Boolean) : [];
    const what = names.length === added.length && names.length
      ? `Added ${joinNames(names)}. ${names.length === 1 ? "It's" : "They're"} under Bots in the sidebar.`
      : `Added ${added.length} ${added.length === 1 ? "bot" : "bots"} to your home, under Bots in the sidebar.`;
    const leftOut = there ? ` ${there} already in this home ${there === 1 ? "was" : "were"} left out.` : "";
    // Said once, with what came of the apps: a second note would take the first's place before it's read.
    notify([`${what}${leftOut}`, ...(await setUpApps(apps))].join(" "));
  }

  return {
    newBotOpen,
    creating,
    createError,
    newBotTemplate,
    newBotScreen,
    openNewBot,
    openTeams,
    createBot,
    addTeam,
    addBots
  };
}
