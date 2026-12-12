import { defineComponent } from "vue";
import { describe, expect, it } from "vitest";
import AppNavigation from "../../src/components/apps/AppNavigation.vue";
import AppSettingsPage from "../../src/components/apps/AppSettingsPage.vue";
import { renderedWithPresses } from "./ssrPresses.js";

// An app's navigation (AppNavigation.vue, D-168): a phone's navigation bar holds at most five destinations, its first
// five everyday screens in order, while the rail wider holds every one. An app with no Settings screens has a Settings
// page that says there's nothing to set up (AppSettingsPage.vue).
const SIX = ["list", "run", "pantry", "recipes", "plans", "budget"];
const DEFINITION = {
  home: "list",
  navigation: { items: SIX.map((screen) => ({ screen, label: screen[0].toUpperCase() + screen.slice(1), icon: "star" })) },
  screens: Object.fromEntries(SIX.map((screen) => [screen, { content: [] }]))
};
const locationOf = (key) => ({ path: `/apps/shop/${key}`, query: {} });
// The router's link as a destination uses it (custom): its address and its move, nothing followed.
const RouterLink = defineComponent({
  name: "RouterLink",
  props: { to: { type: Object, required: true }, replace: { type: Boolean, default: false }, custom: { type: Boolean, default: false } },
  setup: (props, { slots }) => () => slots.default?.({ href: props.to.path, navigate: () => {} })
});
const destinations = async (width) => (await renderedWithPresses(AppNavigation, { definition: DEFINITION, screen: "list", trail: [], locationOf }, { clientWidth: width, components: { RouterLink } }))
  .drawn.filter((each) => each.name === "AppNavDestination").map((destination) => destination.props.label);

describe("an app's navigation with six everyday screens", () => {
  it("on a phone is a bar of its first five, in order", async () => {
    expect(await destinations(390)).toEqual(["List", "Run", "Pantry", "Recipes", "Plans"]);
  });

  it("wider is a rail of all six", async () => {
    expect(await destinations(1280)).toEqual(["List", "Run", "Pantry", "Recipes", "Plans", "Budget"]);
  });
});

describe("an app's Settings page with no Settings screens", () => {
  it("says there's nothing to set up, with the settings icon", async () => {
    const { drawn, text } = await renderedWithPresses(AppSettingsPage, { items: [], locationOf });
    const empty = drawn.find((each) => each.name === "AppEmpty");
    expect([text, empty.props.icon]).toEqual(["This app has nothing to set up.", "$settings"]);
  });
});
