import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Add bots' A ready-made set (D-105, D-109) when its read is refused: the sets, or one set's bots, say the server's own
// sentence in place with Try again (docs/ui-style.md section 9), and a read that failed without one keeps Mercbot's
// words. A bot's app that couldn't be checked says so beside the bot, with Try again, never the offer silently missing,
// as One bot and Suggested bots say it. The routes are stand-ins refusing as the server does (botTeams.js knownTeam) or
// failing as a lost connection.
const refusal = (status, message) => Object.assign(new Error(message), { status, code: "bots_team_unknown" });
const reads = vi.hoisted(() => ({ gallery: null, team: null, apps: async () => ({}) }));
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: { gallery: () => reads.gallery() } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { templates: () => reads.apps() } }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { team: () => reads.team() } }));
const { default: MercbotTeamScreen } = await import("../../src/components/mercbot/MercbotTeamScreen.vue");

/** The screen's alert's words, after `read` has run its read once more. */
async function alertText(props, read) {
  const { html } = await rendered(MercbotTeamScreen, props, (setup) => read(setup));
  return /role="alert"><p>([^<]*)<\/p>/u.exec(html)?.[1] ?? null;
}

describe("Add bots' sets when their read fails", () => {
  it("say why a set's bots were refused, in the server's words", async () => {
    reads.team = async () => { throw refusal(404, "There's no ready-made set by that name."); };
    expect(await alertText({ team: "gone" }, (setup) => setup.loadTeam("gone"))).toBe("There's no ready-made set by that name.");
  });

  it("say why the list of sets was refused, in the server's words", async () => {
    reads.gallery = async () => { throw refusal(403, "You can't add bots to this home."); };
    expect(await alertText({}, (setup) => setup.loadTeams())).toBe("You can't add bots to this home.");
  });

  it("keep Mercbot's words, and that it couldn't be reached, when nothing answered", async () => {
    const UNREACHED = "Couldn't reach Mercbot. Check your connection and try again.";
    reads.gallery = async () => { throw Object.assign(new Error("Failed to fetch"), { status: 0 }); };
    reads.team = reads.gallery;
    expect([
      await alertText({}, (setup) => setup.loadTeams()),
      await alertText({ team: "family" }, (setup) => setup.loadTeam("family"))
    ]).toEqual([`The sets couldn't be loaded. ${UNREACHED}`, `That set couldn't be loaded. ${UNREACHED}`]);
  });
});

describe("Add bots' set whose bot works with an app the home's apps couldn't say", () => {
  const MEALS_SET = { id: "family", bots: [{ slug: "cook", name: "Cook", color: "#1E86FC", shape: "round", tag: "Meals", description: "Plans meals.", appTemplate: "meals", inHome: false }] };
  const UNREACHED = Object.assign(new Error("Mercbot couldn't reach BotApps just now."), { status: 503, code: "apps_catalogue_unreachable" });

  it("says why beside the bot, with Try again, and offers no app", async () => {
    reads.team = async () => MEALS_SET;
    reads.apps = async () => { throw UNREACHED; };
    const { text } = await rendered(MercbotTeamScreen, { team: "family" }, (setup) => setup.loadTeam("family"));
    expect([text.includes("Mercbot couldn't reach BotApps just now. Try again"), text.includes("Also set up its")]).toEqual([true, false]);
  });

  it("offers the app once Try again reads it", async () => {
    reads.team = async () => MEALS_SET;
    reads.apps = async () => { throw UNREACHED; };
    const { text } = await rendered(MercbotTeamScreen, { team: "family" }, async (setup) => {
      await setup.loadTeam("family");
      reads.apps = async () => ({ templates: [{ key: "meals", name: "Meals", inHome: null }], canManage: true });
      await setup.loadApps();
    });
    expect([text.includes("Also set up its Meals app, ready to use"), text.includes("couldn't reach BotApps")]).toEqual([true, false]);
  });
});
