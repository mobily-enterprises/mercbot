import { createSSRApp, h, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { bareMount } from "./bareMount.js";
import { textOf } from "./ssrRendered.js";

// A new app arriving (amazing mode, P21, plan item 26; J3 step 7): a draft card that has just come sends the draft's
// bubble out of itself into the bubbles, once, as every new thing arrives (arrivals.js); publishing it turns its ring solid with a burst of eight dots; and the
// card itself offers Have a look (the preview on the stage, grown out of the card) where Classic offers Preview. The
// client tests have no DOM: the move (morph.js morphFrom) is a stand-in recording what played, the card's box is a
// stand-in's, and the shell's preview (useDraftPreview.js) is a stand-in recording what it was asked.
const moves = vi.hoisted(() => ({ played: [] }));
vi.mock("../../src/components/mercbot/morph.js", async (original) => ({
  ...(await original()),
  morphFrom: (from, element, options) => {
    moves.played.push({ from, element: element.name, options });
    return {};
  }
}));
const home = vi.hoisted(() => ({ read: null, opened: [] }));
vi.mock("../../src/components/apps/usePinnedApps.js", () => ({
  APPS_CHANGED: "mercbot:apps-changed",
  appsChanged: () => {},
  readApps: () => ({ asked: 1, answer: home.read })
}));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => (app, path) => home.opened.push([app.slug, path]) }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: { publish: async () => ({ number: 3 }), list: async () => home.read }
}));

const { ARRIVAL_FRESH_MS, ARRIVAL_WAITS_MS, BURST_DOTS, announceArrival, arrivalStart, arrivesNow, arrivingSlugs, burstDots, flyArrival, landArrivals, notePublished, publishedDrafts, takeArrival } =
  await import("../../src/components/mercbot/draftArrival.js");
const { PREVIEW_KEY } = await import("../../src/components/mercbot/previewStage.js");
const { default: MercbotAppDraftCard } = await import("../../src/components/apps/MercbotAppDraftCard.vue");
const { default: MercbotAppBubbles } = await import("../../src/components/mercbot/MercbotAppBubbles.vue");

const NOW = Date.parse("2026-12-21T12:00:00Z");
const ago = (ms) => new Date(NOW - ms).toISOString();
const cardOf = (id, slug, createdAt = ago(5000)) => ({ id, kind: "app_draft", createdAt, body: { slug, name: slug[0].toUpperCase() + slug.slice(1), summary: "A tracker", versionId: "11" } });
const boxOf = (name, box, extra = {}) => ({ name, getBoundingClientRect: () => box, ...extra });
const CARD_BOX = { left: 40, top: 300, width: 420, height: 120 };

// The page's clock stands at NOW, so a card's freshness is the age the test gives it, however long the run takes.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  moves.played.length = 0;
  home.opened.length = 0;
  for (const slug of arrivingSlugs()) takeArrival(slug);
  for (const slug of Object.keys(publishedDrafts)) delete publishedDrafts[slug];
});

describe("whether a draft card's bubble flies out of it", () => {
  it("flies for a card posted a moment ago, once a page, never for one from long ago or without its time", () => {
    const flown = new Set(["9"]);
    expect([
      arrivesNow(cardOf(1, "orders"), NOW, flown),
      arrivesNow(cardOf(2, "orders", ago(ARRIVAL_FRESH_MS + 1000)), NOW, flown),
      arrivesNow(cardOf(9, "orders"), NOW, flown),
      arrivesNow({ ...cardOf(3, "orders"), createdAt: undefined }, NOW, flown)
    ]).toEqual([true, false, false, false]);
  });

  it("starts at the bubble's own size at the card's trailing edge, so it pops out of the card", () => {
    expect(arrivalStart(CARD_BOX, 52)).toEqual({ left: 392, top: 334, width: 52, height: 52 });
  });

  it("bursts eight dots round the bubble, the first straight up, going round clockwise", () => {
    const dots = burstDots(40);
    expect([dots.length, BURST_DOTS, dots[0], dots[2], dots[4], dots[6]]).toEqual([8, 8, { x: 0, y: -40 }, { x: 40, y: 0 }, { x: 0, y: 40 }, { x: -40, y: 0 }]);
  });
});

describe("a draft's bubble flying from its card into the bubbles", () => {
  it("flies from where the card is now into its bubble once it's drawn, fading in, then forgets it", () => {
    const card = boxOf("card", CARD_BOX);
    const announced = announceArrival(cardOf(21, "orders", ago(1000)), card);
    const bubble = boxOf("bubble", { left: 1200, top: 600, width: 52, height: 52 });
    landArrivals((slug) => (slug === "orders" ? bubble : null));
    landArrivals((slug) => (slug === "orders" ? bubble : null));
    expect([announced, moves.played, arrivingSlugs()]).toEqual([
      true,
      [{ from: { left: 392, top: 334, width: 52, height: 52 }, element: "bubble", options: { kind: "place", fade: true } }],
      []
    ]);
  });

  it("waits for a bubble not drawn yet (the home's apps still being read), and gives up after a few seconds", () => {
    announceArrival(cardOf(22, "orders", ago(1000)), boxOf("card", CARD_BOX));
    landArrivals(() => null);
    const waited = arrivingSlugs();
    const late = takeArrival("orders", NOW + ARRIVAL_WAITS_MS + 1);
    expect([waited, late, moves.played]).toEqual([["orders"], null, []]);
  });

  it("forgets a card whose bubble never came once it has waited, so a closed chat's card isn't kept", () => {
    announceArrival(cardOf(24, "orders", ago(1000)), boxOf("card", CARD_BOX));
    landArrivals(() => null, NOW + 1000);
    const waiting = arrivingSlugs();
    landArrivals(() => null, NOW + ARRIVAL_WAITS_MS + 1);
    expect([waiting, arrivingSlugs(), moves.played]).toEqual([["orders"], [], []]);
  });

  it("doesn't fly from a card no longer on the page", () => {
    announceArrival(cardOf(23, "orders", ago(1000)), boxOf("card", CARD_BOX, { isConnected: false }));
    expect(flyArrival(takeArrival("orders"), boxOf("bubble", CARD_BOX))).toBeNull();
  });
});

/** A draft card drawn in amazing mode (the shell's preview given) or Classic, mounted with its whole life. */
function mountCard(message, { amazing = true, offer = null } = {}) {
  const asked = [];
  const previews = {
    on: { value: amazing },
    look: (...args) => { asked.push(["look", args[0].id, args[1], Boolean(args[2])]); return true; },
    publish: async (slug, chatId) => { asked.push(["publish", slug, chatId]); notePublished(slug, 4); return 4; },
    pinAsked: async (slug) => { asked.push(["pinAsked", slug]); return offer; },
    keepAsBubble: async (pin) => { asked.push(["keepAsBubble", pin.id]); }
  };
  home.read = Promise.resolve({ apps: [{ slug: message.body.slug, draftVersionId: "11" }], pins: [] });
  const mounted = bareMount({
    setup: () => {
      if (amazing) return () => h({ provide: { [PREVIEW_KEY]: previews }, render: () => h(MercbotAppDraftCard, { message, chatId: "5" }) });
      return () => h(MercbotAppDraftCard, { message, chatId: "5" });
    }
  });
  return { ...mounted, asked };
}
// The card's own refs and functions: under the page's preview in amazing mode, straight under the page in Classic.
const cardState = (mounted) => {
  const under = mounted.instance.subTree.component;
  return (under.subTree.component || under).setupState;
};

describe("a draft card in amazing mode", () => {
  // As it's mounted (onMounted), with its box on the page: the client tests draw no elements, so it's given one.
  const drawnCard = (mounted) => Object.assign(cardState(mounted), { root: boxOf("card", CARD_BOX) });

  it("sends its bubble out as it comes", () => {
    const one = mountCard(cardOf(31, "orders", ago(2000)));
    drawnCard(one).sendBubble();
    expect(arrivingSlugs()).toEqual(["orders"]);
    one.unmount();
  });

  it("doesn't send it again for the same card drawn again", () => {
    const fresh = cardOf(37, "orders", ago(2000));
    const one = mountCard(fresh);
    drawnCard(one).sendBubble();
    const first = takeArrival("orders");
    const again = mountCard(fresh);
    drawnCard(again).sendBubble();
    expect([Boolean(first), arrivingSlugs()]).toEqual([true, []]);
    [one, again].forEach((each) => each.unmount());
  });

  it("doesn't send it in Classic", () => {
    const classic = mountCard(cardOf(32, "stock", ago(2000)), { amazing: false });
    drawnCard(classic).sendBubble();
    expect(arrivingSlugs()).toEqual([]);
    classic.unmount();
  });

  it("offers Have a look, which opens the preview grown out of the card", async () => {
    const mounted = mountCard(cardOf(33, "orders", ago(ARRIVAL_FRESH_MS * 2)));
    const card = drawnCard(mounted);
    card.haveALook();
    expect([card.amazing, mounted.asked]).toEqual([true, [["look", 33, "5", true]]]);
    mounted.unmount();
  });

  it("publishes through the shell's preview, then asks an owner whether it floats as a bubble for everyone", async () => {
    const mounted = mountCard(cardOf(34, "orders", ago(ARRIVAL_FRESH_MS * 2)), { offer: { id: "a-orders", pins: [] } });
    const card = cardState(mounted);
    await card.publish();
    const asked = card.pin;
    await card.keepIt();
    expect([card.state, card.published, asked, mounted.asked, card.pin]).toEqual([
      "published", 4, { id: "a-orders", pins: [] },
      [["publish", "orders", "5"], ["pinAsked", "orders"], ["keepAsBubble", "a-orders"]],
      null
    ]);
    mounted.unmount();
  });

  it("says it's published once the preview published it", async () => {
    const mounted = mountCard(cardOf(35, "orders", ago(ARRIVAL_FRESH_MS * 2)));
    notePublished("orders", 6);
    await Promise.resolve();
    const card = cardState(mounted);
    expect([card.state, card.published]).toEqual(["published", 6]);
    mounted.unmount();
  });
});

describe("a published draft's bubble", () => {
  it("bursts with eight dots, its ring no longer dashed", async () => {
    const app = { id: "a-orders", slug: "orders", name: "Orders", icon: "apps", color: "primary", kind: "app", liveVersionId: "v2", draftVersionId: null };
    home.read = Promise.resolve({ apps: [app], pins: [], canManage: true });
    notePublished("orders", 2);
    const dock = { state: reactive({ apps: [{ slug: "orders", name: "Orders" }], active: "orders", beside: "" }), press: () => {}, openApps: { keepKnown: () => {} } };
    let setup = null;
    const page = createSSRApp({ render: () => h(MercbotAppBubbles, { dock, me: "7" }) });
    page.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    page.mixin({ async serverPrefetch() { if (this.$.type === MercbotAppBubbles) { setup = this.$.setupState; await setup.load(); } } });
    const html = await renderToString(page);
    const bubble = html.match(/<button[^>]*data-testid="app-bubble-orders"[\s\S]*?<\/button>/u)[0];
    expect([bubble.includes("mb-bubbles__bubble--draft"), bubble.includes("mb-bubbles__bubble--open"), (bubble.match(/mb-bubbles__dot/gu) || []).length, textOf(bubble)]).toEqual([false, true, 8, ""]);
  });
});
