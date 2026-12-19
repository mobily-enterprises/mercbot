import { markRaw, nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { MENU_REACTIONS } from "../../src/components/mercbot/messageMenus.js";
import { bareMount } from "./bareMount.js";
import { mountedForKeys } from "./keyPresses.js";

// A message's menus in a chat's timeline (MercbotTimeline.vue, D-114): the right-click menu, which leaves a link's,
// selected words' and a message still sending's to the browser; the React and More buttons, one menu of each for the
// whole timeline, which a second press closes and which give the focus back to their button; and the one tooltip that
// names those buttons, 330 ms after the pointer rests on one, at once for the keyboard, never on a device without hover.
// The timeline is mounted with its whole life (its watchers) on a moved clock; the browser's events are stand-ins
// carrying what the timeline reads of them, and the page's selection, focus and hover are the test's.
const page = vi.hoisted(() => ({ hoverNone: false, selection: "" }));
vi.mock("@/browser.js", async (importOriginal) => ({
  ...(await importOriginal()),
  pageMatchesMedia: (query) => query === "(hover: none)" && page.hoverNone
}));
vi.mock("vuetify", async (importOriginal) => ({
  ...(await importOriginal()),
  useTheme: () => ({ current: { value: { dark: false, colors: {} } } })
}));
vi.mock("../../src/components/mercbot/useBlocks.js", () => ({ useBlocks: () => ({ isBlocked: () => false }) }));
vi.mock("../../src/components/apps/MercbotViewCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotAppDraftCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotFieldRemovalCard.vue", () => ({ default: { render: () => null } }));
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");

const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false, waitingTask: null };
const CHAT = { id: "9", kind: "public", title: "Kitchen", directBotId: null, people: [{ userId: "1", name: "Anna Rossi" }, { userId: "2", name: "Ben Rossi" }], bots: [CHEF] };
const said = (id, userId, text, extra = {}) => ({ id, kind: "text", role: "user", authorUserId: userId, authorBotId: null, body: { text }, createdAt: "2026-11-22T10:00:00.000Z", ...extra });
const BENS = said("1", "2", "Oak or walnut?");
const MINE = said("2", "1", "Oak.");

let mounted = null;
/** The timeline for Anna (person 1), mounted; its own state and functions. */
function timeline(messages = [BENS, MINE]) {
  mounted = bareMount(MercbotTimeline, { me: "1", chat: CHAT, messages });
  return mounted.setup;
}

/** A right-click on a message, at 40, 60, on an element that is (`inLink`) or isn't inside a link. */
function rightClick({ inLink = false } = {}) {
  return { clientX: 40, clientY: 60, target: { closest: (selectors) => (inLink && selectors === "a[href]" ? {} : null) }, preventDefault: vi.fn() };
}
/**
 * A message's action button (React, Reply or More), named `name`, focused when the test says; an element, which Vue never
 * makes reactive.
 */
const actionButton = (name, { focusVisible = false } = {}) => markRaw({
  isConnected: true,
  focus: vi.fn(),
  getAttribute: (attribute) => (attribute === "aria-label" ? name : null),
  matches: (selectors) => selectors === ":focus-visible" && focusVisible,
  contains: () => false
});
/** An event on the action button: its target inside the button. */
const onButton = (button, type) => ({ type, currentTarget: button, target: { closest: (selectors) => (selectors === ".mb-action" ? button : null) } });

beforeEach(() => {
  setCurrentHome("rossi");
  Object.assign(page, { hoverNone: false, selection: "" });
  vi.stubGlobal("window", { getSelection: () => ({ toString: () => page.selection }) });
});
afterEach(() => {
  mounted?.unmount();
  mounted = null;
  vi.useRealTimers();
});

describe("a message's right-click menu", () => {
  const titles = (setup) => setup.contextMenu.items.map((entry) => entry.title);

  it("opens on another person's message at the pointer, with Reply, Copy and the reactions", () => {
    const setup = timeline();
    const event = rightClick();
    setup.openMessageMenu(event, BENS);
    expect([setup.contextMenu.open, setup.contextMenu.target, titles(setup), setup.contextMenu.reactions, event.preventDefault.mock.calls.length])
      .toEqual([true, [40, 60], ["Reply", "Copy"], MENU_REACTIONS, 1]);
  });

  it("offers no reactions on the person's own message", () => {
    const setup = timeline();
    setup.openMessageMenu(rightClick(), MINE);
    expect([setup.contextMenu.open, titles(setup), setup.contextMenu.reactions]).toEqual([true, ["Reply", "Copy"], []]);
  });

  it("opens no menu on a message still sending, leaving the browser's", () => {
    const setup = timeline();
    const event = rightClick();
    setup.openMessageMenu(event, { ...MINE, pending: true });
    expect([setup.contextMenu.open, event.preventDefault.mock.calls.length]).toEqual([false, 0]);
  });

  it("opens no menu on a message that failed to send, leaving the browser's", () => {
    const setup = timeline();
    const event = rightClick();
    setup.openMessageMenu(event, { ...MINE, failed: true });
    expect([setup.contextMenu.open, event.preventDefault.mock.calls.length]).toEqual([false, 0]);
  });

  it("leaves a link's own menu to the browser", () => {
    const setup = timeline();
    const event = rightClick({ inLink: true });
    setup.openMessageMenu(event, BENS);
    expect([setup.contextMenu.open, event.preventDefault.mock.calls.length]).toEqual([false, 0]);
  });

  it("leaves selected words' menu to the browser, so a part of a message can be copied", () => {
    const setup = timeline();
    page.selection = " walnut ";
    const event = rightClick();
    setup.openMessageMenu(event, BENS);
    expect([setup.contextMenu.open, event.preventDefault.mock.calls.length]).toEqual([false, 0]);
  });

  // A reply that failed is drawn as its own line, not a message bubble: right-clicking that line opens its menu, with the
  // reference to mention when reporting it. Its template runs as the browser runs it, so the line's own listener is the one used.
  it("opens on a reply that failed, with Copy reference", () => {
    const failed = { id: "3", kind: "error", role: "assistant", authorUserId: null, authorBotId: "7", body: { text: "Couldn't get a reply. Something went wrong on Mercbot's side. Try again, and if it keeps happening, mention Ref A7K2." }, ref: "A7K2", createdAt: "2026-11-22T10:01:00.000Z" };
    const page = mountedForKeys(MercbotTimeline, new URL("../../src/components/mercbot/MercbotTimeline.vue", import.meta.url), { me: "1", chat: CHAT, messages: [BENS, failed] }, { MercbotMenu: { render: () => null } });
    page.rightClick("mb-timeline__error", rightClick());
    expect([page.setup.contextMenu.open, titles(page.setup)]).toEqual([true, ["Reply", "Copy", "Copy reference"]]);
    page.unmount();
  });
});

describe("a message's React and More menus", () => {
  /** A press on the button as the browser makes one: the pointer down, then the click. */
  const press = (setup, button, kind, message) => {
    setup.pressAction(onButton(button, "pointerdown"));
    setup.openAction(onButton(button, "click"), kind, message);
  };

  it("opens the menu at the button pressed", () => {
    const setup = timeline();
    const react = actionButton("React");
    press(setup, react, "react", BENS);
    expect([setup.actionMenu.open, setup.actionMenu.kind, setup.actionMenu.target, setup.actionMenu.message]).toEqual([true, "react", react, BENS]);
  });

  it("closes when the button of the menu that's open is pressed again", () => {
    const setup = timeline();
    const react = actionButton("React");
    press(setup, react, "react", BENS);
    press(setup, react, "react", BENS);
    expect(setup.actionMenu.open).toBe(false);
  });

  it("moves to another button pressed while it's open", () => {
    const setup = timeline();
    const react = actionButton("React");
    const more = actionButton("More");
    press(setup, react, "react", BENS);
    press(setup, more, "more", BENS);
    expect([setup.actionMenu.open, setup.actionMenu.kind, setup.actionMenu.target]).toEqual([true, "more", more]);
  });

  it("gives the focus back to its button when it closes with the focus in the menu", async () => {
    const setup = timeline();
    const more = actionButton("More");
    press(setup, more, "more", BENS);
    await nextTick();
    vi.stubGlobal("document", { body: {}, activeElement: { closest: (selectors) => (selectors === ".v-overlay__content" ? {} : null) } });
    setup.actionMenu = { ...setup.actionMenu, open: false };
    await nextTick();
    await nextTick();
    expect(more.focus.mock.calls.length).toBe(1);
  });

  it("leaves the focus where the person moved it when it closes", async () => {
    const setup = timeline();
    const more = actionButton("More");
    press(setup, more, "more", BENS);
    await nextTick();
    vi.stubGlobal("document", { body: {}, activeElement: { closest: () => null } });
    setup.actionMenu = { ...setup.actionMenu, open: false };
    await nextTick();
    await nextTick();
    expect(more.focus.mock.calls.length).toBe(0);
  });
});

describe("the tooltip naming a message's actions", () => {
  it("names the button the pointer rests on after 330 ms, not before", async () => {
    vi.useFakeTimers();
    const setup = timeline();
    const react = actionButton("React");
    setup.showActionTip(onButton(react, "pointerover"));
    await vi.advanceTimersByTimeAsync(329);
    const before = setup.actionTip.open;
    await vi.advanceTimersByTimeAsync(1);
    expect([before, setup.actionTip.open, setup.actionTip.text, setup.actionTip.target]).toEqual([false, true, "React", react]);
  });

  it("names a button reached by the keyboard at once", () => {
    const setup = timeline();
    const reply = actionButton("Reply", { focusVisible: true });
    setup.showActionTip(onButton(reply, "focusin"));
    expect([setup.actionTip.open, setup.actionTip.text]).toEqual([true, "Reply"]);
  });

  it("never shows on a device without hover", async () => {
    vi.useFakeTimers();
    page.hoverNone = true;
    const setup = timeline();
    setup.showActionTip(onButton(actionButton("React"), "pointerover"));
    setup.showActionTip(onButton(actionButton("Reply", { focusVisible: true }), "focusin"));
    await vi.advanceTimersByTimeAsync(330);
    expect(setup.actionTip.open).toBe(false);
  });

  it("hides once a menu opens", async () => {
    const setup = timeline();
    const more = actionButton("More", { focusVisible: true });
    setup.showActionTip(onButton(more, "focusin"));
    const shown = setup.actionTip.open;
    setup.openAction(onButton(more, "click"), "more", BENS);
    await nextTick();
    expect([shown, setup.actionTip.open]).toEqual([true, false]);
  });

  it("isn't shown when the pointer leaves before 330 ms", async () => {
    vi.useFakeTimers();
    const setup = timeline();
    const react = actionButton("React");
    setup.showActionTip(onButton(react, "pointerover"));
    await vi.advanceTimersByTimeAsync(200);
    setup.hideActionTip({ ...onButton(react, "pointerout"), relatedTarget: null });
    await vi.advanceTimersByTimeAsync(130);
    expect(setup.actionTip.open).toBe(false);
  });
});
