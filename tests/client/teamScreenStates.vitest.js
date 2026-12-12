import { describe, expect, it, vi } from "vitest";
import { childrenIn, rendered } from "./ssrRendered.js";

// Add bots' A ready-made set (D-105, D-109) while the sets, or one set's bots, are on their way: rows in the shape of
// what comes, said to be loading, never a blank area. The routes are stand-ins held open.
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: { gallery: () => new Promise(() => {}) } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { templates: async () => ({}) } }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { team: () => new Promise(() => {}) } }));
const { default: MercbotTeamScreen } = await import("../../src/components/mercbot/MercbotTeamScreen.vue");

const screenHtml = async (props) => (await rendered(MercbotTeamScreen, props)).html;

describe("Add bots' sets while they load", () => {
  it("shows the list of sets in its shape, said to be loading", async () => {
    const html = await screenHtml({});
    expect(html).toMatch(/<div class="mb-ctemp__loading" aria-busy="true" aria-label="Loading the sets">/u);
    expect(childrenIn(html, /aria-label="Loading the sets"/u), "a placeholder for each of three rows").toHaveLength(3);
  });

  it("shows a set's bots in their shape, said to be loading", async () => {
    const html = await screenHtml({ team: "family" });
    expect(html).toMatch(/<div class="mb-ctemp__loading" aria-busy="true" aria-label="Loading the set">/u);
    expect(childrenIn(html, /aria-label="Loading the set"/u), "a placeholder for each of three rows").toHaveLength(3);
  });
});
