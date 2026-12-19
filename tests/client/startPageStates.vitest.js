import { describe, expect, it, vi } from "vitest";
import { renderedWithPresses } from "./ssrPresses.js";

// Mercbot's main address (src/pages/index.vue, D-36) when it can't take the person into a home: a read of the homes that
// failed says so, with Try again, which reads them again and goes on into the home; in a copy with invitations too,
// someone in no home makes their first one there (D-295). The homes route and the router are stand-ins: the route fails
// while `stand.failures` is above 0, else answers `stand.homes`.
const stand = vi.hoisted(() => ({ homes: [], failures: 0, reads: 0, replaced: [], pills: [], screens: [] }));
vi.mock("vue-router", () => ({ useRoute: () => ({ query: {} }), useRouter: () => ({ replace: (to) => stand.replaced.push(to) }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({
  usePaths: () => ({ page: (path, { params } = {}) => (params?.workspaceSlug ? `/w/${params.workspaceSlug}${path === "/" ? "" : path}` : path) })
}));
// The first-home screen, whose own steps tests/client/firstHome.vitest.js proves, is a stand-in that names itself.
vi.mock("../../src/components/mercbot/MercbotFirstHome.vue", () => ({ default: { name: "MercbotFirstHome", render: () => null } }));
vi.mock("../../src/components/mercbot/homesApi.js", () => ({
  useHomes: () => ({
    async load() {
      stand.reads += 1;
      if (stand.failures > 0) {
        stand.failures -= 1;
        throw Object.assign(new Error("Network request failed."), { status: 0 });
      }
      return stand.homes;
    }
  })
}));
const { config } = await import("../../config/public.js");
const { default: StartPage } = await import("../../src/pages/index.vue");

/**
 * The start page once its read of the homes is done: its words. Each pill it draws is kept in `stand.pills` as it's
 * given, with the click a press runs.
 */
async function opened() {
  const { text, drawn } = await renderedWithPresses(StartPage, {}, { drive: (setup) => setup.open(), vuetify: false });
  stand.pills = drawn.filter((each) => each.name === "MercbotPill").map((each) => each.given);
  stand.screens = drawn.map((each) => each.name).filter((name) => name === "MercbotFirstHome");
  return text;
}

describe("the start page when the homes can't be read", () => {
  it("says Mercbot couldn't load your homes, with Try again, and goes nowhere", async () => {
    Object.assign(stand, { homes: [{ slug: "rossi" }], failures: 1, reads: 0, replaced: [] });
    expect([await opened(), stand.replaced]).toEqual(["Your homes didn't load. Couldn't reach Mercbot. Check your connection and try again. Try again", []]);
  });

  it("reads the homes again on Try again, and goes on into the home", async () => {
    Object.assign(stand, { homes: [{ slug: "rossi" }], failures: 1, reads: 0, replaced: [] });
    await opened();
    const [tryAgain] = stand.pills;
    await tryAgain.onClick();
    expect([stand.reads, stand.replaced]).toEqual([2, [{ path: "/w/rossi", query: {} }]]);
  });
});

// No home is made for the person, and the first one is theirs to make (D-295, amending D-36): in a copy with invitations
// too, someone in no home makes their first one, going nowhere until they do.
describe("the start page for someone in no home, in a copy with invitations", () => {
  it("shows the first-home screen, going nowhere until they make one", async () => {
    Object.assign(stand, { homes: [], failures: 0, reads: 0, replaced: [] });
    config.workspaceInvitations.enabled = true;
    try {
      await opened();
      expect([stand.screens, stand.replaced]).toEqual([["MercbotFirstHome"], []]);
    } finally {
      config.workspaceInvitations.enabled = false;
    }
  });
});
