import { getCurrentInstance, h, nextTick } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// An action pressed twice while its request runs (a double click, Enter held) is sent once: its button is pending
// meanwhile (v-pending, which keeps the keyboard's place, never `disabled`) and says what it's doing; once it fails, it
// can be pressed again. Here: a page version's Restore, and a hand-over card's Skip and I'm done. The routes are
// stand-ins whose answers each test releases; the directive is a browser's, so the components get a stand-in.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
const pages = vi.hoisted(() => ({ restores: [], versions: [] }));
vi.mock("../../src/components/mercbot/filesApi.js", () => ({
  pagesApi: {
    versions: async () => ({ versions: pages.versions }),
    restore: (...args) => new Promise((resolve, reject) => pages.restores.push({ args, resolve, reject }))
  }
}));
const computer = vi.hoisted(() => ({ handBacks: [], takeOvers: [] }));
vi.mock("../../src/components/mercbot/computerApi.js", () => ({
  computerKey: (chatId) => String(chatId ?? ""),
  computerApi: {
    handBack: async (chatId) => (computer.handBacks.push(chatId), { messages: [] }),
    takeOver: (chatId) => new Promise((resolve, reject) => computer.takeOvers.push({ chatId, resolve, reject }))
  },
  screenshotUrl: () => "",
  useComputerStream: () => ({ state: { value: "asleep" } })
}));
const handovers = vi.hoisted(() => ({ settles: [] }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: { settleHandover: (...args) => new Promise((resolve, reject) => handovers.settles.push({ args, resolve, reject })) }
}));
const { default: MercbotPageVersions } = await import("../../src/components/mercbot/MercbotPageVersions.vue");
const { default: MercbotHandoverCard } = await import("../../src/components/mercbot/MercbotHandoverCard.vue");
const { default: RequestCard } = await import("../../src/components/mercbot/MercbotRequestCard.vue");
// The request card, its instance noted as it mounts (its parent hears its cancel).
let requestCard = null;
const MercbotRequestCard = { ...RequestCard, setup(props, context) { requestCard = getCurrentInstance(); return RequestCard.setup(props, context); } };
const { useLiveView } = await import("../../src/components/mercbot/useLiveView.js");

describe("a page version's Restore pressed twice", () => {
  const VERSIONS = [{ id: "v2", kind: "save", at: "2026-12-01T10:00:00Z", current: true }, { id: "v1", kind: "save", at: "2026-11-30T10:00:00Z" }];

  it("restores it once, pending meanwhile, and can be pressed again once it failed", async () => {
    pages.versions = VERSIONS;
    pages.restores = [];
    const page = bareMount(MercbotPageVersions, { modelValue: true, botId: "7", path: "/files/bot/Pages/a.html", title: "A" });
    await nextTurn();
    page.setup.restore(VERSIONS[1]);
    page.setup.restore(VERSIONS[1]);
    expect([pages.restores.length, page.setup.restoring]).toEqual([1, "v1"]);
    pages.restores[0].reject(Object.assign(new Error("down"), { status: 503 }));
    await nextTurn();
    expect(page.setup.restoring).toBe("");
    page.setup.restore(VERSIONS[1]);
    expect(pages.restores.length).toBe(2);
    page.unmount();
  });

  it("says Restoring… on the version being restored", async () => {
    pages.versions = VERSIONS;
    pages.restores = [];
    const page = bareMount(MercbotPageVersions, { modelValue: true, botId: "7", path: "/p.html", title: "A" });
    await nextTurn();
    page.setup.restore(VERSIONS[1]);
    expect([page.setup.restoreLabel(VERSIONS[1]), page.setup.restoreLabel({ id: "v0" })]).toEqual(["Restoring…", "Restore"]);
    page.unmount();
  });
});

describe("a hand-over card's Skip or I'm done pressed twice", () => {
  const card = () => {
    const asked = [];
    const page = bareMount(MercbotHandoverCard, {
      chatId: "9",
      me: "2",
      message: { id: "m5", body: { status: "pending", task: "Sign in to the bank", for: { id: "2", name: "Ana" } } },
      onSettle: (outcome, onFail) => asked.push({ outcome, onFail })
    });
    return { page, asked };
  };

  it("asks once, pending meanwhile, and can be pressed again once it failed", async () => {
    const { page, asked } = card();
    page.setup.settle("done");
    page.setup.settle("skipped");
    expect([asked.map((entry) => entry.outcome), page.setup.settling]).toEqual([["done"], "done"]);
    asked[0].onFail();
    await nextTick();
    page.setup.settle("skipped");
    expect(asked.map((entry) => entry.outcome)).toEqual(["done", "skipped"]);
    page.unmount();
  });

  it("is settled once by the shell however often it's asked, and the card hears when it failed", async () => {
    handovers.settles = [];
    computer.handBacks = [];
    const said = [];
    const live = useLiveView({
      store: { appendMessages: () => {}, updateChat: () => {} },
      work: { setWork: () => {}, requestReply: async () => {} },
      chatBotFace: () => null,
      chatLeader: () => null,
      reportFailure: (text) => said.push(text)
    });
    const failed = [];
    const first = live.settleHandover({ message: { id: "m5" }, outcome: "done", chatId: "9", onFail: () => failed.push("first") });
    const second = live.settleHandover({ message: { id: "m5" }, outcome: "done", chatId: "9", onFail: () => failed.push("second") });
    expect(handovers.settles.length).toBe(1);
    handovers.settles[0].reject(Object.assign(new Error("down"), { status: 503 }));
    await Promise.all([first, second]);
    expect([failed, said]).toEqual([["first"], ["That didn't go through. Something went wrong on Mercbot's side. Try again."]]);
    live.settleHandover({ message: { id: "m5" }, outcome: "skipped", chatId: "9" });
    expect(handovers.settles.length, "once it failed, it's asked again").toBe(2);
  });
});

// Take over waits on the chat's computer, which can take seconds to answer (8 Dec: pressed three times, nothing showed
// until it opened). It says Taking over… meanwhile and takes no second press; it's ready again once the shell is done.
describe("a hand-over card's Take over pressed twice", () => {
  it("asks once, saying Taking over… meanwhile, and is ready again once the shell is done", async () => {
    const asked = [];
    const page = bareMount(MercbotHandoverCard, {
      chatId: "9",
      me: "2",
      message: { id: "m5", body: { status: "pending", task: "Sign in to the bank", for: { id: "2", name: "Ana" } } },
      onTakeOver: (done) => asked.push(done)
    });
    page.setup.takeOver();
    page.setup.takeOver();
    expect([asked.length, page.setup.takingOver]).toEqual([1, true]);
    asked[0]();
    await nextTick();
    expect(page.setup.takingOver).toBe(false);
    page.setup.takeOver();
    expect(asked.length).toBe(2);
    page.unmount();
  });

  it("is taken over once by the shell however often it's asked, and each asker hears when it's done", async () => {
    computer.takeOvers = [];
    const live = useLiveView({
      store: { appendMessages: () => {} },
      work: {},
      chatBotFace: () => null,
      chatLeader: () => null,
      reportFailure: () => {}
    });
    const first = live.takeOver({ chatId: "9" });
    const second = live.takeOver({ chatId: "9" });
    expect(computer.takeOvers.length).toBe(1);
    computer.takeOvers[0].resolve({ messages: [] });
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(live.liveView.value).toMatchObject({ chatId: "9", inControl: true });
    live.takeOver({ chatId: "9" });
    expect(computer.takeOvers.length, "once it's done, it can be asked again").toBe(2);
  });
});

describe("a request between bots' Cancel pressed twice", () => {
  const REQUEST = { id: "31", kind: "bot_request", body: { requestId: "3", kind: "ask", status: "working", brief: "Find a plumber", other: { id: "8", name: "Shopper" } } };

  it("asks once, pending and saying Cancelling… meanwhile, and can be pressed again once it failed", async () => {
    const asked = [];
    const card = bareMount({
      render: () => h(MercbotRequestCard, { message: REQUEST, onCancel: (requestId, onFail) => asked.push({ requestId, onFail }) })
    });
    const state = () => requestCard.setupState;
    state().cancel();
    state().cancel();
    expect([asked.map((entry) => entry.requestId), state().cancelling, state().cancelLabel]).toEqual([["3"], true, "Cancelling…"]);
    asked[0].onFail();
    expect([state().cancelling, state().cancelLabel]).toEqual([false, "Cancel"]);
    state().cancel();
    expect(asked.length).toBe(2);
    card.unmount();
  });
});
