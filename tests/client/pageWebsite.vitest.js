import { nextTick, reactive } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { rendered } from "./ssrRendered.js";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";

// A page's place on the home's own website, in its Share (D-84). The first publish to a new website is confirmed first,
// as it puts the page on the internet; a page that doesn't answer at its address says so instead of "Published"; and a
// person the server refuses no longer sees Publish. The website's routes are a stand-in that records each call.
const site = vi.hoisted(() => ({ calls: [], reads: 0, answer: null, refusal: null, website: { baseUrl: "https://example.com/pages/" }, publication: null, canPublish: true }));
// The page's address, which Settings' address joins while Settings is open (useShellDialogs.js), as the router keeps it.
const shell = vi.hoisted(() => ({ route: null, replaced: [] }));
vi.mock("vue-router", () => ({
  useRoute: () => shell.route,
  useRouter: () => ({ replace: (to) => { shell.replaced.push(to.query); shell.route.query = to.query; } })
}));
vi.mock("../../src/components/mercbot/websitesApi.js", () => ({
  websitesApi: {
    page: async () => {
      site.reads += 1;
      return { website: site.website, publication: site.publication, canPublish: site.canPublish, confirmFirst: true };
    },
    publish: async (botId, path, confirmed) => {
      site.calls.push([botId, path, confirmed]);
      if (site.refusal) throw site.refusal;
      return site.answer;
    }
  }
}));

shell.route = reactive({ query: {} });
const { default: MercbotPageWebsite } = await import("../../src/components/mercbot/MercbotPageWebsite.vue");
// Each test starts on the page's address, nothing replaced, the website set up and the page not yet published.
beforeEach(() => {
  shell.replaced = [];
  shell.route.query = { chat: "4", page: "/files/bot/Pages/plan.html", pageBot: "7" };
  Object.assign(site, { calls: [], reads: 0, answer: null, refusal: null, website: { baseUrl: "https://example.com/pages/" }, publication: null, canPublish: true });
});

const PUBLISHED = { website: { baseUrl: "https://example.com/pages/" }, publication: { url: "https://example.com/pages/plan/", publishedAt: "2026-12-01T10:00:00Z" }, canPublish: true };

async function share() {
  const copied = [];
  const part = bareMount(MercbotPageWebsite, { botId: "7", path: "/files/bot/Pages/plan.html", onCopied: (text) => copied.push(text) });
  await vi.waitFor(() => expect(part.setup.state).not.toBe(null));
  return { part, copied };
}

describe("publishing a page to the home's website", () => {
  it("asks first the first time, and publishes only once the person confirms", async () => {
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

// A home with no website: the row says where one is set up, and that place is a press away; Settings opens over the page,
// which stays open when Settings closes (Settings' address, ?settings=website, beside the page's).
describe("a page's Share when the home has no website", () => {
  it("opens Settings → Website over the page, keeping the page in the address", async () => {
    site.website = null;
    const { part } = await share();
    expect(part.setup.website).toBe(null);
    part.setup.openWebsiteSettings();
    expect(shell.replaced).toEqual([{ chat: "4", page: "/files/bot/Pages/plan.html", pageBot: "7", settings: "website" }]);
    part.unmount();
  });

  it("offers an owner or admin Settings → Website, where they set it up", async () => {
    site.website = null;
    const { html, text } = await rendered(MercbotPageWebsite, { botId: "7", path: "/files/bot/Pages/plan.html" }, (setup) => setup.read());
    expect([html.includes(">Settings → Website</button>"), text.includes("Set one up in Settings → Website to publish pages there.")]).toEqual([true, true]);
  });

  // Settings → Website is listed to owners and admins alone (settingsSections.js), so a member is told who sets it up.
  it("tells a member that an owner or admin sets it up, with no way into Settings", async () => {
    Object.assign(site, { website: null, canPublish: false });
    const { html, text } = await rendered(MercbotPageWebsite, { botId: "7", path: "/files/bot/Pages/plan.html" }, (setup) => setup.read());
    expect([html.includes("Settings → Website"), text.includes("The home's owners and admins can set one up to publish pages there.")]).toEqual([false, true]);
  });
});

// Settings → Website opened from the Share and saved there: the Share says so once Settings closes, without closing and
// opening the Share again (User experience pass).
describe("a page's Share after Settings → Website", () => {
  it("reads where the page is published again when Settings closes", async () => {
    site.website = null;
    const { part } = await share();
    part.setup.openWebsiteSettings();
    await nextTick();
    site.website = { baseUrl: "https://example.com/pages/" };
    const { settings: _closed, ...page } = shell.route.query;
    shell.route.query = page;
    await vi.waitFor(() => expect(part.setup.website).toEqual({ baseUrl: "https://example.com/pages/" }));
    expect(site.reads).toBe(2);
    part.unmount();
  });
});

// When a page was published, in British English as Mercbot's words are, in the person's time zone (D-84).
describe("a published page's date", () => {
  it("is said in British style: day, month, year and the 24-hour time", async () => {
    site.publication = { url: "https://example.com/pages/plan/", publishedAt: "2026-12-03T10:54:59Z" };
    const zone = shellPreferences.timeZone;
    shellPreferences.timeZone = "Europe/London";
    try {
      const { part } = await share();
      expect(part.setup.when).toBe("3 Dec 2026, 10:54");
      part.unmount();
    } finally {
      shellPreferences.timeZone = zone;
    }
  });
});
