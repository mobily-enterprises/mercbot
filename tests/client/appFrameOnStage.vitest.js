import { describe, expect, it, vi } from "vitest";
import { renderedWithPresses } from "./ssrPresses.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// An app on amazing mode's stage (plan item 22, P9): its own header is the stage's one bar, so Mercbot rides at its end,
// a tap on him asking about the app as his corner on the stage's bar does, and a swipe down the header puts the stage
// away, as a swipe down the stage's bar does; above the bar of open apps, beside the chats and as a page of its own, the
// header is as it was. The app runs in a frame of the home's page, told where by its address (appEmbed.js embedMode),
// and tells the page around it with small messages (`posted`); its collaborators are stand-ins, and its close
// (useAppExit) records each time it's pressed.
const page = vi.hoisted(() => ({ search: "?in=panel&on=stage", posted: [], left: 0 }));
stubGlobalForFile("window", {
  history: { state: null },
  localStorage: { getItem: () => null, setItem: () => {} },
  get location() { return { search: page.search, origin: "https://mercbot.test" }; },
  get self() { return 1; },
  get top() { return 2; },
  parent: { postMessage: (message) => page.posted.push(message) },
  addEventListener: () => {},
  removeEventListener: () => {}
});
vi.mock("vue-router", () => ({
  useRoute: () => ({ params: { workspaceSlug: "home", slug: "study", path: [] }, query: {}, fullPath: "/w/home/apps/study", path: "/w/home/apps/study" }),
  useRouter: () => ({ replace: () => {}, push: () => {}, afterEach: () => () => {}, options: { history: { listen: () => () => {} } } }),
  onBeforeRouteLeave: () => {},
  onBeforeRouteUpdate: () => {}
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { name: "ShellUpButton", render: () => null } }));
vi.mock("../../src/components/apps/useAppExit.js", () => ({
  useAppExit: () => ({ label: "Put Study away", leave: () => { page.left += 1; } })
}));
vi.mock("../../src/components/apps/useLiveData.js", () => ({ useLiveData: () => ({ catchUp: () => {} }) }));
vi.mock("../../src/components/apps/useAppStyle.js", () => ({ useAppStyle: () => {} }));
vi.mock("../../src/components/apps/scriptFunctions.js", () => ({ browserFunctions: async () => null }));
vi.mock("../../src/components/apps/askInChat.js", () => ({ askBuilder: async () => {} }));
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({ default: { name: "MercbotAvatar", props: ["bot", "size"], render: () => null } }));
for (const part of ["AppDetailsPanel", "AppNode", "ViewActions"]) {
  vi.doMock(`../../src/components/apps/${part}.vue`, () => ({ default: { render: () => null } }));
}
// The app's own look draws what it holds, the header among it.
vi.mock("../../src/components/apps/AppTheme.vue", () => ({ default: { setup: (_props, { slots }) => () => slots.default?.() } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: { get: () => new Promise(() => {}), query: async () => ({ records: [] }), builder: async () => ({ builder: null }) }
}));

const { default: AppFrame } = await import("../../src/components/apps/AppFrame.vue");

/** The frame drawn where `search` says it runs, after `drive` had its setup. */
async function frameIn(search, drive = () => {}) {
  page.search = search;
  page.posted = [];
  page.left = 0;
  return renderedWithPresses(AppFrame, {}, { drive });
}
const touch = (x, y) => ({ changedTouches: [{ clientX: x, clientY: y }] });

describe("an app's header on the stage", () => {
  it("carries Mercbot at its end, the one the stage's bar carries, named for what he's asked about", async () => {
    const { html, drawn } = await frameIn("?in=panel&on=stage");
    const mercbot = drawn.find((each) => each.name === "MercbotAvatar");
    expect([/<button[^>]*aria-label="Ask Mercbot about The app"/u.test(html), mercbot?.props.bot.shape, mercbot?.props.bot.name]).toEqual([true, "mercbot", "Mercbot"]);
  });

  it("asks Mercbot about the app when he's tapped, which puts the stage away", async () => {
    await frameIn("?in=panel&on=stage", (setup) => setup.askMercbot());
    expect(page.posted.filter((message) => message.action === "close")).toEqual([{ source: "mercbot-app", action: "close", slug: "study", ask: true }]);
  });

  it("puts the stage away with a swipe down the header, never with a swipe sideways or a short one", async () => {
    await frameIn("?in=panel&on=stage", (setup) => {
      setup.stageSwipe.start(touch(100, 10));
      setup.stageSwipe.end(touch(160, 30));
      setup.stageSwipe.start(touch(100, 10));
      setup.stageSwipe.end(touch(110, 120));
    });
    expect(page.left).toBe(1);
  });

  it("has no Mercbot above the bar of open apps, beside the chats or as a page of its own", async () => {
    const shown = [];
    for (const search of ["?in=panel&on=layer", "?in=panel", ""]) shown.push((await frameIn(search)).drawn.some((each) => each.name === "MercbotAvatar"));
    expect(shown).toEqual([false, false, false]);
  });
});
