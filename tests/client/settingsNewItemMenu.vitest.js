import { describe, expect, it, vi } from "vitest";
import { keysIn, menuKeys, menusIn } from "./menuPattern.js";
import { renderedWithPresses } from "./ssrPresses.js";

// Settings → Vault's New item (docs/ui-style.md, "Menus") as a screen reader and the keyboard meet it: New item says it
// opens a menu, the menu is named by it and holds its five kinds, each a menu item, and the keys are a menu's. Settings'
// dialog and Vuetify's menu are drawn in place, open; the Vault's own list is nothing.
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("vue-router", () => ({ RouterLink: {}, useRoute: () => ({ query: {} }), useRouter: () => ({ push: async () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => () => {} }));
const none = vi.hoisted(() => ({ __esModule: true, default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotSettingsVault.vue", () => none);
const { default: MercbotSettingsDialog } = await import("../../src/components/mercbot/MercbotSettingsDialog.vue");

/** Settings open on the Vault, for one of the home's owners, on a computer: its HTML and what it drew. */
const vault = () => renderedWithPresses(MercbotSettingsDialog, { modelValue: true, section: "vault", manages: true }, { clientWidth: 1280 });

describe("the Vault's New item", () => {
  it("opens a menu named New item of Login, Card, Secret, Contact info and Import from a CSV file, each a menu item", async () => {
    expect(menusIn((await vault()).html)).toEqual([{
      name: "New item",
      opener: ["menu", "false"],
      items: [["menuitem", "Login"], ["menuitem", "Card"], ["menuitem", "Secret"], ["menuitem", "Contact info"], ["menuitem", "Import from a CSV file"]]
    }]);
  });

  it("moves with the arrows, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    expect(keysIn((await vault()).drawn, 5)).toEqual(menuKeys(5));
  });
});
