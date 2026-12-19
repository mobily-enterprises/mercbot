import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Add bots' A ready-made set (D-105, D-109) when its read is refused: the sets, or one set's bots, say the server's own
// sentence in place with Try again (docs/ui-style.md section 9), and a read that failed without one keeps Mercbot's
// words. The routes are stand-ins refusing as the server does (botTeams.js knownTeam) or failing as a lost connection.
const refusal = (status, message) => Object.assign(new Error(message), { status, code: "bots_team_unknown" });
const reads = vi.hoisted(() => ({ gallery: null, team: null }));
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: { gallery: () => reads.gallery() } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { templates: async () => ({}) } }));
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
