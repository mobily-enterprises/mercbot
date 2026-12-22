import { effectScope, nextTick, ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { appsAreaOf, asksBeforeLeaving, exitLabel, exitPlace, insideApp, openerOf } from "../../src/components/apps/appExit.js";
import { useAppExit } from "../../src/components/apps/useAppExit.js";
import { nextTurn } from "./settle.js";

// The shell's navigation, as JSKIT gives it: the trail of places, the home's paths, and the bar's close (a stand-in that
// keeps the label it's given). The chat a trail names is read through a stand-in of the chat routes.
const shell = vi.hoisted(() => ({ trail: null, closed: null, open: false, released: 0, finished: [] }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/you${path === "/" ? "" : path}` }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/useShellNavigation", () => ({
  useShellNavigation: () => ({ finish: (target) => shell.finished.push(target) }),
  useShellNavigationRuntime: () => ({
    trail: shell.trail,
    setPageClose: (close) => {
      shell.closed = close;
      shell.open = true;
      return () => {
        shell.open = false;
        shell.released += 1;
      };
    }
  })
}));
vi.mock("@jskit-ai/shell-web/client/placement", async () => {
  const { ref: vueRef } = await import("vue");
  return { useWebPlacementContext: () => ({ context: vueRef({ user: { id: "1" } }) }) };
});
const VERA = { chatBotId: "30", botId: "3", name: "Vera", color: "#1E86FC", shape: "cloud", archived: false };
const CHATS = {
  7: { id: "7", kind: "public", title: null, directBotId: "3", people: [{ userId: "1", name: "Anna Rossi" }], bots: [VERA] },
  8: { id: "8", kind: "public", title: null, directBotId: null, people: [{ userId: "1", name: "Anna Rossi" }, { userId: "2", name: "Ben Rossi" }], bots: [VERA] }
};
vi.mock("@/components/mercbot/chatsApi.js", () => ({ chatsApi: { get: async (chatId) => ({ chat: CHATS[chatId] }) } }));

// Leaving an app (D-106): the place the app was opened from is the nearest step of JSKIT's trail outside the app,
// however many of the app's places the trail holds after it, and the app's close says where it goes.
const BASE = "/w/you/apps/contacts";
const steps = (...paths) => paths.map((path) => ({ path, scroll: { left: 0, top: 0 } }));

/**
 * The close of `app` (an app's address, or "" for BotApp Center's), made on JSKIT's `trail` once the chat the trail
 * names has been read; the scope it runs in, which the test stops.
 */
async function exitOn(trail, app) {
  shell.trail = ref(trail);
  shell.finished = [];
  const scope = effectScope();
  scope.run(() => useAppExit(() => app));
  await nextTurn();
  await nextTick();
  return scope;
}

describe("leaving an app", () => {
  it("goes to the place the app was opened from, past every place opened in it", () => {
    const places = Array.from({ length: 16 }, (_, index) => `${BASE}/${index % 2 ? "list" : `edit/${index}`}`);
    expect(openerOf(steps("/w/you", "/w/you?chat=7", BASE, ...places), BASE)).toBe("/w/you?chat=7");
    expect(openerOf(steps("/w/you/apps?tab=data", `${BASE}?version=draft`), BASE)).toBe("/w/you/apps?tab=data");
  });

  it("has no such place after a direct entry, whatever the app's own steps", () => {
    expect(openerOf([], BASE)).toBeNull();
    expect(openerOf(steps(`${BASE}/list`, `${BASE}/edit/2`), BASE)).toBeNull();
    expect(openerOf(undefined, BASE)).toBeNull();
  });

  it("tells the app's own addresses from others", () => {
    expect(insideApp(`${BASE}?version=draft`, BASE)).toBe(true);
    expect(insideApp(`${BASE}/edit/3`, BASE)).toBe(true);
    expect(insideApp(`${BASE}2/list`, BASE)).toBe(false);
    expect(insideApp("/w/you/apps", BASE)).toBe(false);
  });

  it("names where it goes", () => {
    const named = (from, chat) => exitLabel(exitPlace(from, "/w/you"), chat);
    expect(named("/w/you?chat=7", "Vera")).toBe("Back to Vera");
    expect(named("/w/you?chat=7&team=1", "")).toBe("Back to chat");
    expect(named("/w/you/apps?tab=data", "")).toBe("Back to BotApp Center");
    expect(named("/w/you/files", "")).toBe("Back to Home files");
    expect(named("/w/you", "")).toBe("Back to Mercbot");
    expect(named("/w/you/apps/data/contacts", "")).toBe("Back to Mercbot");
    expect(named(null, "")).toBe("Back to Mercbot");
    expect(exitPlace("/w/you/?chat=7", "/w/you/")).toEqual({ place: "chat", chatId: "7" });
  });
});

describe("an app's close", () => {
  /** The close's words after leaving for the app from `chatId`. */
  async function closeFrom(chatId) {
    const scope = await exitOn([{ path: `/w/you?chat=${chatId}` }, { path: "/w/you/apps/contacts" }], BASE);
    scope.stop();
    return shell.closed.label();
  }

  it("names the chat it goes back to as the chat list names it: a direct chat by its bot, another by who else is in it", async () => {
    expect(await closeFrom("7")).toBe("Back to Vera");
    expect(await closeFrom("8")).toBe("Back to Ben and Vera");
  });
});

// One close for the whole apps area (D-123): an app's own places replace each other's history entries, and the close of
// an app or of Apps leaves through JSKIT's finish() for the nearest place of the trail outside the area.
const AREA = appsAreaOf("/w/you");
const ROOM = "/w/you?chat=7";

/**
 * A stand-in of the tab's history and JSKIT's trail, as JSKIT keeps them: a push adds an entry and puts the page left
 * on the trail (a top-level page, like a room, starts it again), a replace takes the open entry's place and keeps the
 * trail, and finish() replaces the open entry, its trail cut to the steps before the target.
 */
function tab(start) {
  const entries = [{ path: start, trail: [] }];
  let at = 0;
  const open = () => entries[at];
  const inner = (path) => path.startsWith(`${AREA}`) || path.startsWith("/w/you/files");
  return {
    open,
    entries: () => entries.slice(0, at + 1).map((entry) => entry.path),
    push(path) {
      const trail = inner(path) ? [...open().trail, { path: open().path }] : [];
      entries.splice(at + 1, Infinity, { path, trail });
      at += 1;
    },
    replace(path) {
      entries[at] = { path, trail: open().trail };
    },
    finish(path) {
      const index = open().trail.findIndex((step) => step.path === path);
      entries[at] = { path, trail: index < 0 ? [] : open().trail.slice(0, index) };
    },
    back() {
      at = Math.max(0, at - 1);
    }
  };
}

/** The close as `open` (an app's, given its address, or BotApp Center's) makes it on the tab's open entry: its words and
 * where it finishes. */
async function closeOn(browser, app = "") {
  const scope = await exitOn(browser.open().trail, app);
  const label = shell.closed.label();
  await shell.closed.close();
  scope.stop();
  return { label, target: shell.finished.at(-1) };
}

describe("the apps area's close", () => {
  it("finds where the area was entered, past Apps, every app and every table", () => {
    const steps = (...paths) => paths.map((path) => ({ path }));
    expect(openerOf(steps(ROOM, AREA, `${AREA}/cats?version=draft`), AREA)).toBe(ROOM);
    expect(openerOf(steps("/w/you/files", `${AREA}?tab=data`, `${AREA}/data/pets`), AREA)).toBe("/w/you/files");
    expect(openerOf(steps(AREA, `${AREA}/cats`), AREA)).toBeNull();
    expect(insideApp("/w/you/appsx", AREA)).toBe(false);
  });

  it("from a room, BotApp Center, the Cats draft and two of its screens, lands on BotApp Center in one press, whose close lands on the room", async () => {
    const browser = tab(ROOM);
    browser.push(AREA);
    browser.push(`${AREA}/cats?version=draft`);
    // The app's own screens replace its entry (AppFrame's navigation).
    browser.replace(`${AREA}/cats/next_due?version=draft`);
    browser.replace(`${AREA}/cats/vet_visits?version=draft`);
    expect(browser.entries()).toEqual([ROOM, AREA, `${AREA}/cats/vet_visits?version=draft`]);

    // The app's close: BotApp Center in one press, in the app's entry, never its screens (D-158).
    const closed = await closeOn(browser, `${AREA}/cats`);
    expect(closed).toEqual({ label: "Back to BotApp Center", target: AREA });
    browser.finish(closed.target);
    expect(browser.entries()).toEqual([ROOM, AREA, AREA]);

    // BotApp Center's own close lands on the room in one press.
    const fromApps = await closeOn(browser);
    expect(fromApps).toEqual({ label: "Back to Vera", target: ROOM });
    browser.finish(fromApps.target);
    expect(browser.entries()).toEqual([ROOM, AREA, ROOM]);
  });

  it("entered directly, leaves for the home's chats", async () => {
    // A pasted address of an app, or of BotApp Center.
    const browser = tab(`${AREA}/cats`);
    expect(await closeOn(browser, `${AREA}/cats`)).toEqual({ label: "Back to Mercbot", target: "/w/you" });
    const fromApps = tab(AREA);
    expect(await closeOn(fromApps)).toEqual({ label: "Back to Mercbot", target: "/w/you" });
    // BotApp Center entered directly, then an app: the app's close goes back to BotApp Center.
    fromApps.push(`${AREA}/cats`);
    expect(await closeOn(fromApps, `${AREA}/cats`)).toEqual({ label: "Back to BotApp Center", target: AREA });
  });
});

// A close goes back one level (D-158): an app opened from BotApp Center goes back to BotApp Center, whose close goes to the
// chat BotApp Center was opened from; an app opened from a chat goes straight back to it.
describe("going back one level", () => {
  /** Where the close goes, and its words, with `trail` behind the page; `app` when the page is an app. */
  async function closing(trail, app = "") {
    const scope = await exitOn(trail.map((path) => ({ path })), app);
    shell.closed.close();
    scope.stop();
    return { to: shell.finished[0], label: shell.closed.label() };
  }

  it("leaves an app opened from BotApp Center for BotApp Center, as it was", async () => {
    expect(await closing(["/w/you?chat=7", "/w/you/apps?tab=apps", `${BASE}/list`], BASE))
      .toEqual({ to: "/w/you/apps?tab=apps", label: "Back to BotApp Center" });
  });

  it("leaves BotApp Center for the chat it was opened from", async () => {
    expect(await closing(["/w/you?chat=7", "/w/you/apps"])).toEqual({ to: "/w/you?chat=7", label: "Back to Vera" });
  });

  it("leaves an app opened from a chat for that chat", async () => {
    expect(await closing(["/w/you/apps", "/w/you?chat=8", BASE, `${BASE}/edit/2`], BASE))
      .toEqual({ to: "/w/you?chat=8", label: "Back to Ben and Vera" });
  });
});

// Back out of an app asks first (D-163): the phone's or browser's Back leaving the app, never its close or a move inside.
describe("leaving an app by Back", () => {
  it("asks only when Back takes the person out of the app", () => {
    expect(asksBeforeLeaving({ popped: true, to: "/w/you/apps", app: BASE })).toBe(true);
    expect(asksBeforeLeaving({ popped: true, to: "/w/you?chat=7", app: BASE })).toBe(true);
    expect(asksBeforeLeaving({ popped: true, to: `${BASE}/list`, app: BASE }), "a step inside the app").toBe(false);
    expect(asksBeforeLeaving({ popped: false, to: "/w/you/apps", app: BASE }), "the app's own close").toBe(false);
  });
});

// Below an app's top level (D-167) the app gives the bar's arrow back to the shell, as its Up; on the top level it is
// the app's close again.
describe("the app's close below its top level", () => {
  it("is claimed on a top-level screen, given back below it, and claimed again on the way back up", async () => {
    shell.trail = ref([]);
    shell.open = false;
    shell.released = 0;
    const below = ref(false);
    const scope = effectScope();
    scope.run(() => useAppExit(() => BASE, { closes: () => !below.value }));
    await nextTick();
    expect([shell.open, shell.closed.label()]).toEqual([true, "Back to Mercbot"]);
    below.value = true;
    await nextTick();
    expect([shell.open, shell.released]).toEqual([false, 1]);
    below.value = false;
    await nextTick();
    expect([shell.open, shell.closed.label()]).toEqual([true, "Back to Mercbot"]);
    scope.stop();
    expect([shell.open, shell.released]).toEqual([false, 2]);
  });
});

// An open app's frame closes in the page around it: on amazing mode's stage its close puts the stage away, the app still
// open, and says so with the app's name; on its own screen above the bar it goes back to the chats; beside them, Close.
describe("an open app's close in the page around it", () => {
  it("puts the app away on the stage, by name, goes back to the chats above the bar, and closes beside them", async () => {
    shell.trail = ref([]);
    const name = ref("");
    const labels = [];
    for (const on of ["stage", "layer", ""]) {
      const scope = effectScope();
      const { label } = scope.run(() => useAppExit(() => BASE, { embed: { mode: "panel", on, slug: "study" }, name: () => name.value }));
      name.value = "";
      labels.push(label.value);
      name.value = "Study";
      labels.push(label.value);
      scope.stop();
    }
    expect(labels).toEqual(["Put the app away", "Put Study away", "Back to chats", "Back to chats", "Close", "Close"]);
  });
});
