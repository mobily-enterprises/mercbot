import { describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { elements, rendered, textOf } from "./ssrRendered.js";
import { nextTurn } from "./settle.js";

// The folder the file browser (FileBrowser.vue) and the place picker (MercbotPlacePicker.vue) are at is its crumb's
// current location (aria-current="location"), so a screen reader says where it is, as the eye sees it in its stronger
// colour; the crumbs above it aren't. Each is opened at Home files, then its folder Recipes; the folder route is a
// stand-in listing every folder empty, and the picker's dialog is shown in place, as it is once open.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("vuetify", async (original) => ({ ...(await original()), useDisplay: () => ({ xs: ref(false), width: ref(1280) }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report: () => {} }) }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  filesApi: {
    places: async () => ({ places: [{ kind: "home" }] }),
    list: async (botId, folder) => ({ path: folder, entries: [] })
  }
}));
const { orderPlaces } = await import("../../src/components/files/filePlaces.js");
const { default: FileBrowser } = await import("../../src/components/files/FileBrowser.vue");
const { default: MercbotPlacePicker } = await import("../../src/components/files/MercbotPlacePicker.vue");

/** Each crumb in some HTML (its class starting `crumb`): its words and its aria-current. */
const crumbs = (html, crumb) => [...html.matchAll(new RegExp(`<button([^>]*class="${crumb}[^"]*"[^>]*)>([\\s\\S]*?)</button>`, "gu"))]
  .map(([, tag, inside]) => [textOf(inside), elements(`<button${tag}>`, /^<button/u)[0]["aria-current"] ?? null]);

/** `component` once it's at Home files' Recipes. */
async function atRecipes(component, props) {
  const { html } = await rendered(component, props, async (setup) => {
    await nextTurn();
    expect(setup.current?.path).toBe(setup.place?.root);
    await setup.go(setup.place, `${setup.place.root}/Recipes`);
    await nextTurn();
    expect(setup.current?.path).toBe(`${setup.place.root}/Recipes`);
  }, { clientWidth: 1280 });
  return html;
}

describe("the folder a browser is at", () => {
  it("is the file browser's current location among its crumbs", async () => {
    expect(crumbs(await atRecipes(FileBrowser, {}), "mb-files__crumb")).toEqual([["Home files", null], ["Recipes", "location"]]);
  });

  it("is the place picker's current location among its crumbs", async () => {
    const props = { modelValue: true, mode: "move", places: orderPlaces([{ kind: "home" }]), start: "home", path: "/files/chat/menu.md", from: "chat:9" };
    expect(crumbs(await atRecipes(MercbotPlacePicker, props), "mb-picker__crumb")).toEqual([["Home files", null], ["Recipes", "location"]]);
  });
});
