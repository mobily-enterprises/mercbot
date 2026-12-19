import { describe, expect, it, vi } from "vitest";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { wordsIn } from "./ssrRendered.js";

// Your account → Your homes (MercbotAccountHomes.vue): every home the person is in, read in one request from JSKIT's
// workspaces as the home switcher reads them, each with its name and the person's role in it, an owner's saying they own
// it; Open goes to the home; Make a new home opens New home; someone in no home is told so. The server is a stand-in for
// GET /api/workspaces (JSON:API, as JSKIT answers it), noting each request; the router notes where the page goes.
const server = vi.hoisted(() => ({ homes: [], refuse: false, reads: [] }));
vi.mock("../../src/components/mercbot/httpClient.js", () => ({
  httpClient: {
    request: async (url, { method = "GET" } = {}) => {
      if (url !== "/api/workspaces" || method !== "GET") throw new Error(`Not a stand-in route: ${method} ${url}`);
      server.reads.push(`${method} ${url}`);
      if (server.refuse) throw Object.assign(new Error("Service unavailable"), { status: 503 });
      return { data: server.homes.map(([id, slug, name, roleSid]) => ({ type: "workspaces", id, attributes: { slug, name, roleSid } })) };
    }
  }
}));
const went = vi.hoisted(() => []);
vi.mock("vue-router", async (original) => ({ ...(await original()), useRouter: () => ({ push: async (to) => { went.push(to); } }) }));
// The app's addresses: a home's page is /w/<slug>.
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({
  usePaths: () => ({ page: (path, { surface, params } = {}) => (surface === "home" ? `/w/${params.workspaceSlug}${path === "/" ? "" : path}` : path) })
}));
// New home is its own screen's (settingsStates.vitest.js): here only whether it's open.
vi.mock("../../src/components/mercbot/MercbotNewHomeDialog.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return { default: defineComponent({ name: "MercbotNewHomeDialog", props: { open: Boolean }, render() { return h("p", { class: "new-home" }, this.open ? "New home open" : ""); } }) };
});

const { default: MercbotAccountHomes } = await import("../../src/components/account/MercbotAccountHomes.vue");

const ROSSI = ["1", "rossi", "Rossi family", "owner"];
const SHOP = ["2", "shop", "The shop", "admin"];
const CLUB = ["3", "club", "Book club", "member"];

/** Your homes once the server has answered with `homes` (or refused): its HTML, words and what was drawn. */
async function opened(homes, { refuse = false } = {}) {
  Object.assign(server, { homes, refuse, reads: [] });
  went.length = 0;
  return renderedWithPresses(MercbotAccountHomes, {}, { clientWidth: 1280, drive: (setup) => setup.read() });
}

const rows = (html) => wordsIn(html, /class="mb-set-row"/u);

describe("Your homes", () => {
  it("lists every home the person is in with their role in it, an owner's saying they own it", async () => {
    const { html } = await opened([ROSSI, SHOP, CLUB]);
    expect(rows(html)).toEqual(["R Rossi family Owner · You own this home Open", "T The shop Admin Open", "B Book club Member Open"]);
  });

  it("reads the homes in one request, however many there are", async () => {
    await opened([ROSSI, SHOP, CLUB]);
    expect(server.reads).toEqual(["GET /api/workspaces"]);
  });

  it("goes to a home with its Open", async () => {
    const { drawn } = await opened([ROSSI, SHOP, CLUB]);
    await pressOf(drawn, "MercbotPill", "Open The shop")();
    expect(went).toEqual(["/w/shop"]);
  });

  it("opens New home with Make a new home", async () => {
    const { drawn } = await opened([ROSSI]);
    pressOf(drawn, "MercbotPill", "Make a new home")();
    const newHome = drawn.find((each) => each.name === "MercbotAccountHomes").setup.newHome;
    expect(newHome).toBe(true);
  });

  it("tells someone in no home so, with Make a new home beside it", async () => {
    const { html } = await opened([]);
    expect(rows(html)).toEqual(["You're not in any home yet Make a new home"]);
  });

  it("says when the homes didn't load, with Try again, which reads them again", async () => {
    const { html, drawn } = await opened([ROSSI], { refuse: true });
    server.refuse = false;
    await pressOf(drawn, "MercbotPill", "Try again")();
    expect([rows(html), server.reads]).toEqual([["Your homes didn't load. Something went wrong on Mercbot's side. Try again. Try again"], ["GET /api/workspaces", "GET /api/workspaces"]]);
  });
});
