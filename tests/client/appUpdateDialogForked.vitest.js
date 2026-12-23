import { describe, expect, it, vi } from "vitest";
import { wordsIn } from "./ssrRendered.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { promiseSteps } from "./settle.js";

// Has updates (AppUpdateDialog.vue, D-162) for an app the person changed (forked): its template's update is merged by
// the Builder in two steps, the first only exploring, which opens the app's chat with the Builder asking it to compare
// and explain, then closes. An app that follows its template and was up to date already says so. The Builder's chat, the
// router and the apps routes are stand-ins; the dialog's body is drawn in place.
const api = vi.hoisted(() => ({ asked: [], refuse: null, answer: null, held: null }));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("vue-router", () => ({ useRouter: () => ({ push: async () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/casa${path}` }) }));
vi.mock("@/components/mercbot/homeApi.js", () => ({ homePath: (path) => path, requestInHome: async () => ({}) }));
vi.mock("../../src/components/apps/askInChat.js", () => ({
  askBuilder: async (_router, ask) => {
    api.asked.push(ask);
    if (api.held) await api.held;
    if (api.refuse) throw api.refuse;
  }
}));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  ...(await original()),
  appsApi: { takeTemplateUpdate: async () => api.answer }
}));
const { default: AppUpdateDialog } = await import("../../src/components/apps/AppUpdateDialog.vue");

const EXPLORE = "Its template has an update. Before changing anything, compare this app with its template's latest version and " +
  "explain what would change and how, including which of my changes would be kept. Don't apply it yet.";

async function draw(app) {
  api.asked = [];
  const emitted = [];
  const page = await renderedWithPresses(AppUpdateDialog, {
    app,
    onUpdated: (message) => emitted.push(["updated", message]),
    onClose: () => emitted.push(["close"]),
    onFailed: (message) => emitted.push(["failed", message])
  });
  return { emitted, ...page };
}
const FORKED = { slug: "orders", name: "Orders", forked: true };

describe("a forked app's update", () => {
  it("is merged in two steps, exploring first", async () => {
    expect(wordsIn((await draw(FORKED)).html, /^<li/u)).toEqual([
      "Explore the differences. The Builder compares the two and explains what would change and how. Nothing changes yet.",
      "Apply them , if you want to, when the Builder asks. It makes a draft for you to check and publish."
    ]);
  });

  it("offers Not now and Explore the differences", async () => {
    expect((await draw(FORKED)).drawn.filter((each) => each.name === "MercbotPill").map((pill) => pill.words)).toEqual(["Not now", "Explore the differences"]);
  });

  it("Explore the differences opens the Builder's chat and sends its request to compare and explain, then closes", async () => {
    api.refuse = null;
    const { drawn, emitted } = await draw(FORKED);
    await pressOf(drawn, "MercbotPill", "Explore the differences")();
    await promiseSteps();
    expect([api.asked, emitted]).toEqual([[{ chat: "/w/casa/", appSlug: "orders", line: EXPLORE, send: true }], [["close"]]]);
  });

  it("asks the Builder once, Explore pressed twice while its chat opens", async () => {
    api.refuse = null;
    let opened = null;
    api.held = new Promise((resolve) => { opened = resolve; });
    const { drawn, emitted } = await draw(FORKED);
    const explore = pressOf(drawn, "MercbotPill", "Explore the differences");
    explore();
    explore();
    api.held = null;
    opened();
    await promiseSteps();
    expect([api.asked.length, emitted]).toEqual([1, [["close"]]]);
  });

  it("says the Builder's chat couldn't open, and stays open, when it couldn't", async () => {
    api.refuse = new Error("");
    const { drawn, emitted } = await draw(FORKED);
    await pressOf(drawn, "MercbotPill", "Explore the differences")();
    await promiseSteps();
    expect(emitted).toEqual([["failed", "The Builder's chat couldn't open. Try again."]]);
  });
});

describe("an app that follows its template", () => {
  it("already up to date says so", async () => {
    api.answer = { updated: false };
    const { drawn, emitted } = await draw({ slug: "orders", name: "Orders", forked: false });
    await pressOf(drawn, "MercbotPill", "Update")();
    await promiseSteps();
    expect(emitted).toEqual([["updated", "Orders was up to date already."]]);
  });
});
