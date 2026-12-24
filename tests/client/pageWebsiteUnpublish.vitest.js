import { reactive } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { rendered } from "./ssrRendered.js";
import { nextTurn } from "./settle.js";

// A published page's place on the home's own website, in its Share (MercbotPageWebsite.vue, D-84): Unpublish takes it
// off and says so, or says the server's refusal; Copy puts its address on the clipboard, or says how to copy it when the
// browser wouldn't; and Publish again and Unpublish, for the home's owners and admins only (D-84), publish it anew or
// take it off. The website's routes
// are a stand-in that records each call; the clipboard is a stand-in.
const site = vi.hoisted(() => ({ calls: [], canPublish: true, refusal: null }));
const PATH = "/files/bot/Pages/plan.html";
const PUBLISHED = vi.hoisted(() => ({ website: { baseUrl: "https://example.com/pages/" }, publication: { url: "https://example.com/pages/plan/", publishedAt: "2026-12-01T10:00:00Z" } }));
vi.mock("vue-router", () => ({ useRoute: () => reactive({ query: {} }), useRouter: () => ({ replace: () => {} }) }));
vi.mock("../../src/components/mercbot/websitesApi.js", () => ({
  websitesApi: {
    page: async () => ({ ...PUBLISHED, canPublish: site.canPublish, confirmFirst: false }),
    publish: async (botId, path, confirmed) => {
      site.calls.push(["publish", botId, path, confirmed]);
      return { ...PUBLISHED, canPublish: true, check: { ok: true } };
    },
    unpublish: async (botId, path) => {
      site.calls.push(["unpublish", botId, path]);
      if (site.refusal) throw site.refusal;
      return { website: PUBLISHED.website, publication: null, canPublish: site.canPublish };
    }
  }
}));
const { default: MercbotPageWebsite } = await import("../../src/components/mercbot/MercbotPageWebsite.vue");

beforeEach(() => {
  Object.assign(site, { calls: [], canPublish: true, refusal: null });
});

/** The published page's part of its Share, once read: its state, and what it told the Share it did. */
async function share() {
  const copied = [];
  const part = bareMount(MercbotPageWebsite, { botId: "7", path: PATH, onCopied: (text) => copied.push(text) });
  await nextTurn();
  return { part, copied };
}

/** The pills the published page's part draws, by their words, once read. */
async function pills() {
  const { drawn } = await renderedWithPresses(MercbotPageWebsite, { botId: "7", path: PATH }, { drive: (setup) => setup.read() });
  return { drawn, words: drawn.filter((each) => each.name === "MercbotPill").map((each) => each.words) };
}

describe("Unpublish on a published page", () => {
  it("takes the page off the website and says so", async () => {
    const { part, copied } = await share();
    await part.setup.unpublish();
    expect([site.calls, part.setup.publication, copied]).toEqual([[["unpublish", "7", PATH]], null, ["Taken off your website"]]);
    part.unmount();
  });

  it("says the server's refusal, and leaves the page published", async () => {
    site.refusal = Object.assign(new Error("Only people in this home can take its pages off its website."), { status: 403 });
    const { part, copied } = await share();
    await part.setup.unpublish();
    expect([part.setup.problem, part.setup.publication.url, copied]).toEqual([
      "Only people in this home can take its pages off its website.", "https://example.com/pages/plan/", []
    ]);
    part.unmount();
  });
});

describe("Copy on a published page", () => {
  it("puts the page's address on the clipboard and says so", async () => {
    const written = [];
    vi.stubGlobal("navigator", { clipboard: { writeText: async (text) => { written.push(text); } } });
    const { part, copied } = await share();
    await part.setup.copyAddress();
    expect([written, copied, part.setup.problem]).toEqual([["https://example.com/pages/plan/"], ["Address copied"], ""]);
    part.unmount();
  });

  it("says how to copy the address when the browser wouldn't", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: async () => { throw new Error("NotAllowedError"); } } });
    const { part, copied } = await share();
    await part.setup.copyAddress();
    expect([copied, part.setup.problem]).toEqual([[], "The address couldn't be copied. Select it and copy it instead."]);
    part.unmount();
  });
});

describe("Publish again on a published page", () => {
  it("is offered to the home's owners and admins, beside Unpublish", async () => {
    expect((await pills()).words).toEqual(["Copy", "Open", "Publish again", "Unpublish"]);
  });

  it("isn't offered to a member, and neither is Unpublish: they copy and open its address, and are told who can", async () => {
    site.canPublish = false;
    expect((await pills()).words).toEqual(["Copy", "Open"]);
    const { text } = await rendered(MercbotPageWebsite, { botId: "7", path: PATH }, (setup) => setup.read());
    expect(text).toContain("Only the home's owners and admins can publish it again or unpublish it.");
  });

  it("publishes the page anew", async () => {
    const { drawn } = await pills();
    await pressOf(drawn, "MercbotPill", "Publish again")();
    expect(site.calls).toEqual([["publish", "7", PATH, false]]);
  });
});
