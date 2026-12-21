import { nextTick, reactive, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// What an app's frame (AppFrame.vue) does with what its buttons and the home tell it: a celebration plays for 2600 ms
// (D-143), a second one starting it again; changes in a connected app are asked about one at a time (D-136), Go ahead
// making the first; news of the person's chat with the app's bot marks Ask unread while the chat is closed (D-147); and
// an address whose app has nothing to show says why. The server, the router and the home's chat news are stand-ins; the
// clock is the test's where the frame's own wait is what's proved.
const calls = vi.hoisted(() => ({ route: null, answer: null, confirmed: [], confirm: null, news: null }));
stubGlobalForFile("window", {
  history: { state: null },
  location: { search: "", origin: "http://mercbot.test" },
  navigator: { maxTouchPoints: 0, userAgent: "" },
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  localStorage: { getItem: () => null, setItem: () => {} },
  addEventListener: () => {},
  removeEventListener: () => {}
});
stubGlobalForFile("CSS", { supports: () => false, escape: (text) => text });
vi.mock("vue-router", () => ({
  useRoute: () => calls.route,
  useRouter: () => ({ replace: () => {}, push: () => {}, afterEach: () => () => {}, options: { history: { listen: () => () => {} } } }),
  onBeforeRouteLeave: () => {},
  onBeforeRouteUpdate: () => {}
}));
vi.mock("vuetify", () => ({ useDisplay: () => ({ smAndDown: ref(false), width: ref(1400) }), useTheme: () => ({ current: ref({ dark: false, colors: {} }) }) }));
vi.mock("@jskit-ai/shell-web/client/composables/useShellWindowSizeClass", () => ({ useShellWindowSizeClass: () => ({ isCompact: ref(false) }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/home${path}` }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/useAppTrail.js", () => ({ useAppTrail: () => ref([]) }));
vi.mock("../../src/components/apps/useAppExit.js", () => ({ useAppExit: () => ({ label: ref("Back to Apps"), leave: () => {} }) }));
vi.mock("../../src/components/apps/useLiveData.js", () => ({ useLiveData: () => ({ catchUp: () => {} }) }));
vi.mock("../../src/components/apps/useAppStyle.js", () => ({ useAppStyle: () => {} }));
vi.mock("../../src/components/apps/useTopAppBar.js", () => ({ useTopAppBar: () => ({ scrolled: ref(false), height: ref(64) }) }));
vi.mock("../../src/components/apps/scriptFunctions.js", () => ({ browserFunctions: async () => null }));
vi.mock("../../src/components/apps/askInChat.js", () => ({ askBuilder: async () => {} }));
vi.mock("../../src/components/apps/AppTheme.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/AppDetailsPanel.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/AppBotChat.vue", () => ({ default: { render: () => null } }));
// The home's chat news: the frame's follower is kept, and the test tells it which chat's messages changed.
vi.mock("../../src/components/apps/appBotChat.js", async (original) => ({
  ...(await original()),
  followChatNews: (heard) => {
    calls.news = heard;
    return () => {};
  }
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    get: async () => calls.answer(),
    query: async () => ({ records: [] }),
    confirmConnected: async (slug, id) => {
      calls.confirmed.push([slug, id]);
      return calls.confirm();
    }
  }
}));

const { default: AppFrame } = await import("../../src/components/apps/AppFrame.vue");

const SHOP = {
  app: { id: "1", slug: "shop", name: "Shop", kind: "app" },
  definition: { home: "list", screens: { list: { content: [] } } },
  tables: [],
  version: { draft: false }
};

async function openFrame({ answer = SHOP, query = {} } = {}) {
  calls.route = reactive({ params: { workspaceSlug: "home", slug: "shop", path: [] }, query, fullPath: "/w/home/apps/shop", path: "/w/home/apps/shop" });
  calls.answer = () => structuredClone(answer);
  calls.confirmed = [];
  calls.news = null;
  const frame = bareMount(AppFrame);
  await promiseSteps();
  return frame;
}
const said = (frame) => ({ text: frame.setup.snackbar.text, color: frame.setup.snackbar.color });

afterEach(() => vi.useRealTimers());

describe("a button's celebration", () => {
  it("shows its words over the app", async () => {
    const frame = await openFrame();
    frame.setup.carryOut({ effects: [{ celebrate: "Done!" }] }, frame.setup.runtime);
    expect(frame.setup.celebration).toEqual({ message: "Done!", key: 1 });
    frame.unmount();
  });

  it("goes 2600 ms after it began, and not before", async () => {
    vi.useFakeTimers();
    const frame = await openFrame();
    frame.setup.carryOut({ effects: [{ celebrate: "Done!" }] }, frame.setup.runtime);
    await vi.advanceTimersByTimeAsync(2599);
    const before = frame.setup.celebration?.message ?? null;
    await vi.advanceTimersByTimeAsync(1);
    expect([before, frame.setup.celebration]).toEqual(["Done!", null]);
    frame.unmount();
  });

  it("a second one starts again, with its own key, and plays its whole 2600 ms", async () => {
    vi.useFakeTimers();
    const frame = await openFrame();
    frame.setup.carryOut({ effects: [{ celebrate: "Done!" }] }, frame.setup.runtime);
    await vi.advanceTimersByTimeAsync(2000);
    frame.setup.carryOut({ effects: [{ celebrate: "All done!" }] }, frame.setup.runtime);
    await vi.advanceTimersByTimeAsync(2599);
    const before = frame.setup.celebration;
    await vi.advanceTimersByTimeAsync(1);
    expect([before, frame.setup.celebration]).toEqual([{ message: "All done!", key: 2 }, null]);
    frame.unmount();
  });
});

describe("changes in a connected account asked about", () => {
  const TWO = { effects: [{ confirmConnected: { id: "c1", question: "Send the invoice to Ann?" } }, { confirmConnected: { id: "c2", question: "Add Ben to the list?" } }] };

  it("asks about the first change first", async () => {
    const frame = await openFrame();
    frame.setup.carryOut(TWO, frame.setup.runtime);
    expect([frame.setup.askingConfirm, frame.setup.confirming.map((each) => each.question)]).toEqual([true, ["Send the invoice to Ann?", "Add Ben to the list?"]]);
    frame.unmount();
  });

  it("Go ahead makes only the first change, and says what the server did", async () => {
    const frame = await openFrame();
    calls.confirm = async () => ({ done: "Sent the invoice to Ann." });
    frame.setup.carryOut(TWO, frame.setup.runtime);
    await frame.setup.confirmConnected();
    expect([calls.confirmed, said(frame)]).toEqual([[["shop", "c1"]], { text: "Sent the invoice to Ann.", color: undefined }]);
    frame.unmount();
  });

  it("the question closed, the next change is asked about", async () => {
    const frame = await openFrame();
    frame.setup.carryOut(TWO, frame.setup.runtime);
    frame.setup.askingConfirm = false;
    expect([frame.setup.askingConfirm, frame.setup.confirming.map((each) => each.question)]).toEqual([true, ["Add Ben to the list?"]]);
    frame.unmount();
  });

  it("a refused change is said in error, in the server's words", async () => {
    const frame = await openFrame();
    calls.confirm = async () => Promise.reject(new Error("That account isn't connected any more."));
    frame.setup.carryOut(TWO, frame.setup.runtime);
    await frame.setup.confirmConnected();
    expect(said(frame)).toEqual({ text: "That account isn't connected any more.", color: "error" });
    frame.unmount();
  });
});

describe("the app's Ask button", () => {
  const WITH_BOT = { ...SHOP, bot: { id: "b1", name: "Pantry" }, botChat: { chatId: "5", unread: false } };

  it("news of the person's chat with the app's bot, while it's closed, marks it unread", async () => {
    const frame = await openFrame({ answer: WITH_BOT });
    calls.news("5");
    expect(frame.setup.chatNews).toEqual({ chatId: "5", unread: true });
    frame.unmount();
  });

  it("news of another chat leaves it read", async () => {
    const frame = await openFrame({ answer: WITH_BOT });
    calls.news("6");
    expect(frame.setup.chatNews).toEqual({ chatId: "5", unread: false });
    frame.unmount();
  });

  it("opening the chat reads it", async () => {
    const frame = await openFrame({ answer: { ...WITH_BOT, botChat: { chatId: "5", unread: true } } });
    frame.setup.chatting = true;
    await nextTick();
    expect(frame.setup.chatNews).toEqual({ chatId: "5", unread: false });
    frame.unmount();
  });

  // A move to another screen of the app, as the router makes it.
  const moveTo = async (fullPath) => {
    calls.route.fullPath = fullPath;
    await nextTick();
  };

  it("what a button said goes with the chat's next message on the screen its button left the person on", async () => {
    const frame = await openFrame({ answer: WITH_BOT });
    frame.setup.carryOut({ effects: [{ celebrate: "Lesson done! 4 of 4 right" }, { go: { screen: "list", params: {} } }] }, frame.setup.runtime);
    await moveTo("/w/home/apps/shop/list/1");
    expect(frame.setup.onScreen({ shown: false }).notice).toBe("Lesson done! 4 of 4 right");
    frame.unmount();
  });

  it("what a button said stays behind when the person moves to another screen", async () => {
    const frame = await openFrame({ answer: WITH_BOT });
    frame.setup.carryOut({ effects: [{ celebrate: "Lesson done! 4 of 4 right" }, { go: { screen: "list", params: {} } }] }, frame.setup.runtime);
    await moveTo("/w/home/apps/shop/list/1");
    await moveTo("/w/home/apps/shop/list/2");
    expect(frame.setup.onScreen({ shown: false }).notice).toBeUndefined();
    frame.unmount();
  });

  it("what a button said without a move stays behind at the person's next move", async () => {
    const frame = await openFrame({ answer: WITH_BOT });
    frame.setup.carryOut({ effects: [{ notify: "Saved." }] }, frame.setup.runtime);
    await moveTo("/w/home/apps/shop/list/1");
    expect(frame.setup.onScreen({ shown: false }).notice).toBeUndefined();
    frame.unmount();
  });

  // A go to the screen already open changes no address, so the person's next move is their own, to another screen.
  it("what a button said with a move to the screen already open stays behind at the person's next move", async () => {
    const frame = await openFrame({ answer: WITH_BOT });
    await moveTo("/w/home/apps/shop/list");
    frame.setup.carryOut({ effects: [{ celebrate: "Lesson done! 4 of 4 right" }, { go: { screen: "list", params: {} } }] }, frame.setup.runtime);
    await moveTo("/w/home/apps/shop/list/2");
    expect(frame.setup.onScreen({ shown: false }).notice).toBeUndefined();
    frame.unmount();
  });

  it("news of its chat while the chat is open leaves it read", async () => {
    const frame = await openFrame({ answer: WITH_BOT });
    frame.setup.chatting = true;
    await nextTick();
    calls.news("5");
    expect(frame.setup.chatNews).toEqual({ chatId: "5", unread: false });
    frame.unmount();
  });
});

describe("an app with nothing to show at its address", () => {
  it("a draft's address with no draft says the app has no draft", async () => {
    const frame = await openFrame({ answer: { ...SHOP, definition: null }, query: { version: "draft" } });
    expect(frame.setup.problem).toBe("This app has no draft.");
    frame.unmount();
  });

  it("the live address of an app never published says it hasn't been published", async () => {
    const frame = await openFrame({ answer: { ...SHOP, definition: null } });
    expect(frame.setup.problem).toBe("This app hasn't been published yet.");
    frame.unmount();
  });
});
