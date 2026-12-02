import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A page's place on the home's own website, in its Share (D-84). The first publish to a new website is confirmed first,
// as it puts the page on the internet; a page that doesn't answer at its address says so instead of "Published"; and a
// person the server refuses no longer sees Publish. The website's routes are a stand-in that records each call.
const site = vi.hoisted(() => ({ calls: [], answer: null, refusal: null }));
vi.mock("../../src/components/mercbot/websitesApi.js", () => ({
  websitesApi: {
    page: async () => ({ website: { baseUrl: "https://example.com/pages/" }, publication: null, canPublish: true, confirmFirst: true }),
    publish: async (botId, path, confirmed) => {
      site.calls.push([botId, path, confirmed]);
      if (site.refusal) throw site.refusal;
      return site.answer;
    }
  }
}));

const { default: MercbotPageWebsite } = await import("../../src/components/mercbot/MercbotPageWebsite.vue");
const PUBLISHED = { website: { baseUrl: "https://example.com/pages/" }, publication: { url: "https://example.com/pages/plan/", publishedAt: "2026-12-01T10:00:00Z" }, canPublish: true };

async function share() {
  const copied = [];
  const part = bareMount(MercbotPageWebsite, { botId: "7", path: "/files/bot/Pages/plan.html", onCopied: (text) => copied.push(text) });
  await vi.waitFor(() => expect(part.setup.state).not.toBe(null));
  return { part, copied };
}

describe("publishing a page to the home's website", () => {
  it("asks first the first time, and publishes only once the person confirms", async () => {
    site.calls.length = 0;
    site.refusal = null;
    site.answer = { ...PUBLISHED, check: { ok: true } };
    const { part, copied } = await share();
    await part.setup.publish();
    expect([part.setup.confirming, site.calls]).toEqual([true, []]);
    await part.setup.publish(true);
    expect(site.calls).toEqual([["7", "/files/bot/Pages/plan.html", true]]);
    expect(copied).toEqual(["Published to your website"]);
    part.unmount();
  });

  it("says the page doesn't answer at its address instead of saying it's published", async () => {
    site.refusal = null;
    site.answer = { ...PUBLISHED, check: { ok: false, message: "The page didn't answer at https://example.com/pages/plan/." } };
    const { part, copied } = await share();
    await part.setup.publish(true);
    expect([part.setup.warning, copied]).toEqual(["The page didn't answer at https://example.com/pages/plan/.", []]);
    part.unmount();
  });

  it("stops offering Publish to a person the server refuses, with its words", async () => {
    site.refusal = Object.assign(new Error("Only the home's owners and admins can publish to its website."), { status: 403 });
    const { part } = await share();
    await part.setup.publish(true);
    expect([part.setup.canPublish, part.setup.problem]).toEqual([false, "Only the home's owners and admins can publish to its website."]);
    part.unmount();
  });
});
