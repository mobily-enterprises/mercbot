import { nextTick, reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { elements, wordsIn } from "./ssrRendered.js";
import { bareMountChild } from "./bareMount.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { promiseSteps } from "./settle.js";

// Choosing an app's picture and colour (AppIconPicker.vue, D-141): the tile's colour is the radio checked, whatever its
// letters' case; a search no picture matches says so; opened again it starts from the app's own look, its search
// empty; and Ask the Builder to draw one opens the app's chat with the Builder on a line naming the app, then closes, or
// says why it couldn't. The Builder's chat and the router are stand-ins; the dialog's body is drawn in place.
const builder = vi.hoisted(() => ({ asked: [], refuse: null }));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("vue-router", () => ({ useRouter: () => ({ push: async () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/casa${path}` }) }));
vi.mock("@/components/mercbot/homeApi.js", () => ({ homePath: (path) => path, requestInHome: async () => ({}) }));
vi.mock("../../src/components/apps/askInChat.js", () => ({
  askBuilder: async (_router, ask) => {
    builder.asked.push(ask);
    if (builder.refuse) throw builder.refuse;
  }
}));
const { default: AppIconPicker } = await import("../../src/components/apps/AppIconPicker.vue");

const PANTRY = { name: "Pantry", slug: "pantry", icon: "kitchen", color: "#1e5bd8", picture: null, saving: false };

async function draw(props = {}, drive) {
  const emitted = [];
  const page = await renderedWithPresses(AppIconPicker, { open: true, ...PANTRY, "onUpdate:open": (open) => emitted.push(["update:open", open]), onFailed: (message) => emitted.push(["failed", message]), ...props }, { drive });
  return { emitted, ...page };
}

describe("an app's picture and colour", () => {
  it("checks the tile's colour, whatever its letters' case, and no other", async () => {
    const { html } = await draw();
    expect(elements(html, /role="radio"/u).filter((radio) => radio["aria-checked"] === "true").map((radio) => radio["aria-label"])).toEqual(["Blue"]);
  });

  it("says no picture matches a search that finds none", async () => {
    const { html } = await draw({}, (setup) => {
      setup.search = "zzzz";
    });
    expect(wordsIn(html, /class="text-on-surface-variant"/u)).toEqual(["No picture matches."]);
  });

  it("opened again, starts from the app's own look with no search", async () => {
    const props = reactive({ ...PANTRY, open: true });
    const picker = bareMountChild(AppIconPicker, () => ({ ...props }));
    Object.assign(picker.state(), { search: "milk", chosen: { icon: "cake", color: "#00796B" } });
    props.open = false;
    await nextTick();
    props.open = true;
    await nextTick();
    expect([picker.state().search, picker.state().chosen]).toEqual(["", { icon: "kitchen", color: "#1e5bd8" }]);
    picker.unmount();
  });
});

describe("asking the Builder to draw an app's picture", () => {
  it("opens the app's chat with the Builder on a line naming the app, then closes", async () => {
    builder.asked = [];
    builder.refuse = null;
    const { drawn, emitted } = await draw();
    await pressOf(drawn, "VBtn", "Ask the Builder to draw one")();
    await promiseSteps();
    expect([builder.asked, emitted]).toEqual([[{ chat: "/w/casa/", appSlug: "pantry", line: "Draw a picture for the app \"Pantry\" (pantry) and put it on its tile: " }], [["update:open", false]]]);
  });

  it("says the chat couldn't open, and stays open, when it couldn't", async () => {
    builder.asked = [];
    builder.refuse = new Error("");
    const { drawn, emitted } = await draw();
    await pressOf(drawn, "VBtn", "Ask the Builder to draw one")();
    await promiseSteps();
    expect(emitted).toEqual([["failed", "The app's chat with the Builder couldn't open. Try again."]]);
  });
});
