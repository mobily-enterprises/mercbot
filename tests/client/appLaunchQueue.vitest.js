import { reactive } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The installed app opened again while Mercbot is already open (the manifest's launch_handler focus-existing): its
// quick actions and what another app shares arrive in the browser's launchQueue, not as a new page, and go where their
// address says: New room and a share in the shell already open (its ?go=), Recurring tasks as Settings' address, and the
// Files quick action through the start page, as on a first launch. The launch that opened the page itself is done
// already, so it isn't done twice. The route, router and launchQueue are stand-ins.
const page = vi.hoisted(() => ({ route: null, replaced: [], pushed: [] }));
vi.mock("vue-router", () => ({
  useRoute: () => page.route,
  useRouter: () => ({
    replace: (to) => { page.replaced.push(to.query); page.route.query = to.query; },
    push: (to) => page.pushed.push(to)
  })
}));
vi.mock("../../src/components/mercbot/MercbotNotifyNudge.vue", () => ({ default: { render: () => null } }));
const { default: MercbotAppDevice } = await import("../../src/components/mercbot/MercbotAppDevice.vue");

afterEach(() => vi.unstubAllGlobals());

/** The component in a page first opened at `first`, and the launches handed to it. */
function opened(first = "https://mercbot.test/w/rossi?chat=4") {
  let consumer = null;
  vi.stubGlobal("window", {
    location: { origin: "https://mercbot.test", href: "https://mercbot.test/w/rossi?chat=4" },
    launchQueue: { setConsumer: (take) => { consumer = take; } },
    performance: { now: () => 0, mark: () => {}, measure: () => {}, getEntriesByType: () => [{ name: first }] }
  });
  page.route = reactive({ query: { chat: "4" } });
  page.replaced = [];
  page.pushed = [];
  const newChats = [];
  const device = bareMount(MercbotAppDevice, { newChat: () => newChats.push(1), chats: [], selectChat: () => {}, openChatId: () => null, attach: () => {} });
  return { launch: (url) => consumer({ targetURL: url }), newChats, device };
}

describe("a quick action while Mercbot is open", () => {
  it("New room opens New room in the shell already open", () => {
    const app = opened();
    app.launch("https://mercbot.test/?go=new-chat");
    expect([app.newChats.length, page.route.query]).toEqual([1, { chat: "4" }]);
    app.device.unmount();
  });

  it("Recurring tasks opens that section of Settings by its address", () => {
    const app = opened();
    app.launch("https://mercbot.test/?settings=recurring-tasks");
    expect(page.route.query).toEqual({ chat: "4", settings: "recurring-tasks" });
    app.device.unmount();
  });

  it("Files goes through the start page to the home's Files page", () => {
    const app = opened();
    app.launch("https://mercbot.test/?go=files");
    expect(page.pushed).toEqual(["/?go=files"]);
    app.device.unmount();
  });

  it("the launch that opened the page isn't done again", () => {
    const app = opened("https://mercbot.test/?go=new-chat");
    app.launch("https://mercbot.test/?go=new-chat");
    expect([app.newChats.length, page.pushed, page.replaced]).toEqual([0, [], []]);
    app.device.unmount();
  });
});
