import { beforeEach, describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { bareMount, bareMountChild } from "./bareMount.js";
import { mountedForKeys } from "./keyPresses.js";
import { promiseSteps } from "./settle.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { rendered } from "./ssrRendered.js";

// The account menu's items (D-16): the items a copy built on Mercbot adds (extensions.js accountMenu), each in its
// place, the ones not for everyone asked once, the first time the menu opens, and asked again after an answer that
// failed; choosing one closes the menu and runs it. Help centre opens the help in a new tab, Your account asks the sidebar
// to open the account page, and Settings, Keyboard shortcuts and About Mercbot ask the shell to open theirs, each closing
// the menu. The person's picture shows in place of their
// initials, which come back when it doesn't load, until the picture changes. The copy's items, the month's spending and
// the app's addresses are stand-ins; the menus render their content in place, as they do once open.
const copy = vi.hoisted(() => ({ accountMenu: [], spendingActionSection: "spending" }));
vi.mock("../../src/components/mercbot/extensions.js", () => ({ default: copy }));
vi.mock("../../src/components/mercbot/accountApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  accountApi: { usage: () => new Promise(() => {}) }
}));
// The window is a computer's, as wide as Vuetify's display says (a menu mounted without Vuetify asks it too).
vi.mock("vuetify", async (importOriginal) => {
  const { ref } = await import("vue");
  return { ...(await importOriginal()), useDisplay: () => ({ width: ref(1280) }) };
});
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({
  usePaths: () => ({ page: (path, { surface } = {}) => (surface ? `/${surface}${path}` : path) })
}));
vi.mock("../../src/components/mercbot/appInstall.js", async () => {
  const { computed } = await import("vue");
  return { useAppInstall: () => ({ canInstall: computed(() => false), install: async () => {} }) };
});
// The Spending box is its own screen's (accountMenuSpendingPhone.vitest.js).
vi.mock("../../src/components/mercbot/MercbotSpendingBox.vue", () => ({ default: { render: () => null } }));
const inPlaceMenu = vi.hoisted(() => async () => {
  const { defineComponent, h } = await import("vue");
  return defineComponent({
    name: "VMenu",
    inheritAttrs: false,
    setup: (_props, { slots }) => () => h("div", { class: "menu" }, [slots.activator?.({ props: {}, isActive: false }), slots.default?.()])
  });
});
vi.mock("vuetify/components/VMenu", async () => ({ VMenu: await inPlaceMenu() }));

const { default: MercbotAccountMenu } = await import("../../src/components/mercbot/MercbotAccountMenu.vue");
const { shellPreferences } = await import("../../src/components/mercbot/shellPreferences.js");

const PROPS = { displayName: "Anna Rossi", initials: "AR" };
const item = (title, place, more = {}) => ({ title, icon: "$info", place, run: () => {}, ...more });

beforeEach(() => { copy.accountMenu = []; });

/** The menu opened on a computer, its added items asked: its HTML and what a press reaches. */
const opened = (props = {}) => renderedWithPresses(MercbotAccountMenu, { ...PROPS, ...props }, {
  clientWidth: 1280,
  drive: async (setup) => {
    setup.setMenuOpen(true);
    await promiseSteps();
  }
});

/** The menu's rows from the top, by their words, and the divider above its foot. */
const rows = (html) => [...html.matchAll(/<span class="mb-account-menu__text">([^<]*)<\/span>|<hr class="v-divider[^"]*\bmy-1\b/gu)].map(([, words]) => words ?? "divider");

describe("the items a copy adds to the account menu", () => {
  it("puts each in its place: the menu before Help and support, Help and support after Mercbot's own, the foot after Your account and Settings below a divider", async () => {
    copy.accountMenu = [item("Sign out", "foot", { visible: async () => true }), item("Report abuse", "support"), item("Switch account", "menu")];
    const { html } = await opened();
    expect(rows(html)).toEqual([
      "Spending", "Switch account", "Help and support", "Help centre", "Take the apps tour", "Keyboard shortcuts", "About Mercbot", "Report abuse",
      "Your account", "Settings", "Amazing! mode", "divider", "Sign out"
    ]);
  });

  it("has no divider at the foot when the copy adds nothing there", async () => {
    const { html } = await opened();
    expect(rows(html)).toEqual(["Spending", "Help and support", "Help centre", "Take the apps tour", "Keyboard shortcuts", "About Mercbot", "Your account", "Settings", "Amazing! mode"]);
  });

  it("asks whether the person sees an item once, the first time the menu opens, and shows it when they do", async () => {
    const visible = vi.fn(async () => true);
    copy.accountMenu = [item("Sign out", "foot", { visible })];
    const menu = bareMount(MercbotAccountMenu, PROPS);
    const before = [visible.mock.calls.length, menu.setup.added("foot").map((each) => each.title)];
    menu.setup.setMenuOpen(true);
    await promiseSteps();
    menu.setup.setMenuOpen(false);
    menu.setup.setMenuOpen(true);
    await promiseSteps();
    const after = [visible.mock.calls.length, menu.setup.added("foot").map((each) => each.title)];
    menu.unmount();
    expect([before, after]).toEqual([[0, []], [1, ["Sign out"]]]);
  });

  it("leaves out an item the person doesn't see", async () => {
    copy.accountMenu = [item("Sign out", "foot", { visible: async () => false })];
    const menu = bareMount(MercbotAccountMenu, PROPS);
    menu.setup.setMenuOpen(true);
    await promiseSteps();
    const titles = menu.setup.added("foot").map((each) => each.title);
    menu.unmount();
    expect(titles).toEqual([]);
  });

  it("asks again the next time the menu opens when the answer failed, and shows the item once it answers yes", async () => {
    const visible = vi.fn().mockRejectedValueOnce(new Error("Service unavailable")).mockResolvedValueOnce(true);
    copy.accountMenu = [item("Sign out", "foot", { visible })];
    const menu = bareMount(MercbotAccountMenu, PROPS);
    menu.setup.setMenuOpen(true);
    await promiseSteps();
    const first = [visible.mock.calls.length, menu.setup.added("foot").map((each) => each.title)];
    menu.setup.setMenuOpen(false);
    menu.setup.setMenuOpen(true);
    await promiseSteps();
    const second = [visible.mock.calls.length, menu.setup.added("foot").map((each) => each.title)];
    menu.unmount();
    expect([first, second]).toEqual([[1, []], [2, ["Sign out"]]]);
  });

  it("closes the menu and runs an item when it's chosen", async () => {
    const run = vi.fn();
    copy.accountMenu = [item("Sign out", "foot", { run })];
    const { drawn, setup } = await opened();
    pressOf(drawn, "VListItem", "Sign out")();
    expect([run.mock.calls.length, setup.menuOpen]).toEqual([1, false]);
  });
});

describe("Mercbot's own items of the account menu", () => {
  it("Help centre opens the help in a new tab and closes the menu", async () => {
    const open = vi.fn();
    const { drawn, setup } = await opened();
    vi.stubGlobal("window", { open });
    pressOf(drawn, "VListItem", "Help centre")();
    expect([open.mock.calls, setup.menuOpen]).toEqual([[["/help/", "_blank", "noopener"]], false]);
  });

  // The stand-in's address of the account surface's root, /account, is "/account/".
  it("Your account asks to open the account page, /account, and closes the menu", async () => {
    const account = vi.fn();
    const { drawn, setup } = await opened({ onAccount: account });
    pressOf(drawn, "VListItem", "Your account")();
    expect([account.mock.calls, setup.menuOpen]).toEqual([[["/account/"]], false]);
  });

  it("Settings asks the shell to open Settings and closes the menu", async () => {
    const settings = vi.fn();
    const { drawn, setup } = await opened({ onSettings: settings });
    pressOf(drawn, "VListItem", "Settings")();
    expect([settings.mock.calls, setup.menuOpen]).toEqual([[[]], false]);
  });

  // Amazing mode is always one press away from Classic (D-322; the owner: "it must be always possible to switch").
  it("Amazing! mode switches this device to Amazing mode and closes the menu", async () => {
    shellPreferences.mode = "classic";
    try {
      const { drawn, setup } = await opened();
      pressOf(drawn, "VListItem", "Amazing! mode")();
      expect([shellPreferences.mode, setup.menuOpen]).toEqual(["amazing", false]);
    } finally {
      shellPreferences.mode = "";
    }
  });

  // On a computer the Spending row opens its box beside it under the pointer, and a click on the row itself opens
  // Settings → Spending, as the box's See spending does, rather than only closing the menu.
  it("Spending's row, clicked, opens Settings → Spending and closes the menu", async () => {
    const usage = vi.fn();
    const { drawn, setup } = await opened({ onUsage: usage });
    pressOf(drawn, "VListItem", "Spending")();
    expect([usage.mock.calls, setup.menuOpen]).toEqual([[[]], false]);
  });

  it("Keyboard shortcuts asks the shell to show them and closes the menu", async () => {
    const shortcuts = vi.fn();
    const { drawn, setup } = await opened({ onShortcuts: shortcuts });
    pressOf(drawn, "VListItem", "Keyboard shortcuts")();
    expect([shortcuts.mock.calls, setup.menuOpen]).toEqual([[[]], false]);
  });

  it("About Mercbot asks the shell to show it and closes the menu", async () => {
    const about = vi.fn();
    const { drawn, setup } = await opened({ onAbout: about });
    pressOf(drawn, "VListItem", "About Mercbot")();
    expect([about.mock.calls, setup.menuOpen]).toEqual([[[]], false]);
  });
});

/** The account button's face: its picture's address, or its initials. */
const face = (html) => {
  const button = /<button[^>]*class="mb-account[^"]*"[^>]*>([\s\S]*?)<\/button>/u.exec(html)?.[1] ?? "";
  return {
    picture: /<img class="mb-account__picture" src="([^"]*)"/u.exec(button)?.[1] ?? null,
    initials: /<span class="mb-account__initials">([^<]*)<\/span>/u.exec(button)?.[1] ?? null
  };
};

describe("the person's picture on the account button", () => {
  it("shows in place of their initials", async () => {
    expect(face((await rendered(MercbotAccountMenu, { ...PROPS, picture: "/p/1.png" })).html)).toEqual({ picture: "/p/1.png", initials: null });
  });

  it("gives way to the initials when it doesn't load", async () => {
    const { html } = await rendered(MercbotAccountMenu, { ...PROPS, picture: "/p/1.png" }, (setup) => setup.pictureFailed());
    expect(face(html)).toEqual({ picture: null, initials: "AR" });
  });

  it("shows again once the person's picture changes", async () => {
    const props = reactive({ ...PROPS, picture: "/p/1.png" });
    const menu = bareMountChild(MercbotAccountMenu, () => props);
    menu.state().pictureFailed();
    const failed = menu.state().showsPicture;
    props.picture = "/p/2.png";
    await promiseSteps();
    const changed = menu.state().showsPicture;
    menu.unmount();
    expect([failed, changed]).toEqual([false, true]);
  });

  it("gives way when the browser says it failed to load", () => {
    // The menu drawn as its button alone, its activator, which is where the picture is.
    const MercbotMenu = { setup: (_props, { slots }) => () => slots.activator?.({ props: {} }) };
    const menu = mountedForKeys(MercbotAccountMenu, new URL("../../src/components/mercbot/MercbotAccountMenu.vue", import.meta.url), { ...PROPS, picture: "/p/1.png" }, { MercbotMenu });
    const before = menu.setup.showsPicture;
    menu.fireOn("mb-account__picture", "onError", {});
    const after = menu.setup.showsPicture;
    menu.unmount();
    expect([before, after]).toEqual([true, false]);
  });
});

/** The account button's own tag: its classes and the name it shows, if any. */
const accountButton = (html) => {
  const [, classes = "", inside = ""] = /<button[^>]*class="(mb-account[^"]*)"[^>]*>([\s\S]*?)<\/button>/u.exec(html) ?? [];
  return { classes, name: /<span class="mb-account__name">([^<]*)<\/span>/u.exec(inside)?.[1] ?? null };
};

describe("the account button in the sidebar's footer", () => {
  it("stays its initials alone while the menu is open, so Connect accounts keeps its place", async () => {
    const { html } = await opened({ collapsed: true });
    expect(accountButton(html)).toEqual({ classes: "mb-account", name: null });
  });
});
