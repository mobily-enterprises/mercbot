import { watch } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Settings' menus from the keyboard (Settings → Vault's New item): a row the arrows reached keeps the focus while
// Settings finishes coming in, so Enter or Space chooses it; and a choice gives the focus back to New item before the
// dialog it opens notes where the focus was, so that dialog gives it back there as it closes. There's no DOM here: the
// page's focus is a stand-in document's, and the menu's row, New item and Settings' frame are stand-ins that take it.
const page = { activeElement: null, body: { name: "body", isConnected: true, closest: () => null } };

/** A stand-in element that takes focus; `inMenu` if it's inside an open menu (Vuetify's overlay, `.v-menu`). */
const element = (name, { inMenu = false } = {}) => ({
  name,
  isConnected: true,
  focus() { page.activeElement = this; },
  closest: (selector) => (inMenu && selector === ".v-menu" ? { name: "menu" } : null)
});

// Vuetify's dialog (4.3.2, VDialog onAfterEnter) as it finishes coming in: it says so, then moves the focus onto its
// frame unless the focus is inside it already. A menu's row is drawn outside the frame. Its content renders in place.
const settingsDialog = vi.hoisted(() => ({ comeIn: null }));
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h } = await import("vue");
  return {
    VDialog: defineComponent({
      name: "VDialog",
      emits: ["afterEnter"],
      setup(_props, { emit, slots }) {
        const content = { name: "Settings' frame", isConnected: true, focus() { page.activeElement = this; }, closest: () => null };
        settingsDialog.comeIn = () => {
          emit("afterEnter");
          if (page.activeElement !== content) content.focus({ preventScroll: true });
        };
        return () => h("div", { class: "v-dialog" }, slots.default?.());
      }
    })
  };
});
// The menu open, its rows in place; each row's words and what a click on it does (Vuetify's row turns Enter and Space
// into one).
const rows = vi.hoisted(() => new Map());
vi.mock("vuetify/components/VMenu", async () => {
  const { defineComponent, h } = await import("vue");
  return { VMenu: defineComponent({ name: "VMenu", setup: (_props, { slots }) => () => h("div", [slots.activator?.({ props: {} }), slots.default?.()]) }) };
});
vi.mock("vuetify/components/VList", async (original) => {
  const { defineComponent, h } = await import("vue");
  return {
    ...(await original()),
    VListItem: defineComponent({
      name: "VListItem",
      setup: (_props, { attrs, slots }) => () => {
        const content = slots.default?.();
        rows.set(content?.[0]?.children, attrs.onClick);
        return h("div", content);
      }
    })
  };
});
vi.mock("vuetify", async (original) => ({ ...(await original()), useDisplay: () => ({ width: { value: 1280 } }) }));
vi.mock("vue-router", () => ({ RouterLink: {}, useRoute: () => ({ query: {} }), useRouter: () => ({ push: async () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => () => {} }));
// Loaded the way Settings loads a section (defineAsyncComponent), as an ES module.
const none = vi.hoisted(() => ({ __esModule: true, default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotSettingsVault.vue", () => none);
const { default: MercbotSettingsDialog } = await import("../../src/components/mercbot/MercbotSettingsDialog.vue");

beforeEach(() => {
  page.activeElement = page.body;
  rows.clear();
  vi.stubGlobal("document", page);
});
afterEach(() => vi.unstubAllGlobals());

/** Settings open on the Vault, for one of the home's owners: its own functions and refs. */
async function vault() {
  const { setup } = await rendered(MercbotSettingsDialog, { modelValue: true, section: "vault", manages: true });
  return setup;
}

describe("Settings' New item from the keyboard", () => {
  it("leaves the focus on the menu's row the arrows reached as Settings finishes coming in, so Enter chooses it", async () => {
    await vault();
    element("Login", { inMenu: true }).focus();
    settingsDialog.comeIn();
    await Promise.resolve();
    expect(page.activeElement?.name).toBe("Login");
  });

  it("moves the focus onto its frame as it comes in when no menu has it", async () => {
    await vault();
    settingsDialog.comeIn();
    await Promise.resolve();
    expect(page.activeElement?.name).toBe("Settings' frame");
  });
});

describe("a choice from Settings' New item", () => {
  it("puts the focus on New item before the Vault opens the dialog chosen", async () => {
    const setup = await vault();
    // The menu as Vuetify's is once open in a browser: New item is its activator (VOverlay's activatorEl).
    setup.newItemMenu = { activatorEl: element("New item") };
    element("Login", { inMenu: true }).focus();
    let focusAsChosen = null;
    const stop = watch(() => setup.vaultCreate, () => { focusAsChosen = page.activeElement?.name; }, { flush: "sync" });
    rows.get("Login")();
    stop();
    expect([setup.vaultCreate, focusAsChosen]).toEqual(["login", "New item"]);
  });
});
