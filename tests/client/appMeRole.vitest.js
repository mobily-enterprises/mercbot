import { defineComponent } from "vue";
import { describe, expect, it } from "vitest";
import AppNode from "../../src/components/apps/AppNode.vue";
import AppNavigation from "../../src/components/apps/AppNavigation.vue";
import { createScreenRuntime } from "../../src/components/apps/appRuntime.js";
import { navigationFor } from "../../src/components/apps/appNavigation.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { rendered } from "./ssrRendered.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A member's screens know their role in the home (`me.role`, as the app's page answers it): a part whose showIf is for
// the home's owners isn't drawn for a member, and a navigation item whose showIf is for them isn't one of a member's
// destinations (appNavigation.js navigationFor). An item with no showIf, as every app saved before it, shows to everyone.
const MEMBER = { id: "7", name: "Pat", role: "member" };
const OWNER = { id: "1", name: "Sam", role: "owner" };
const OWNERS_NOTE = { type: "text", value: "Only the home's owner sees this.", showIf: '=me.role == "owner"' };

const noteFor = async (me) => {
  const runtime = createScreenRuntime({ slug: "chores", version: "live", tables: [], screen: { content: [OWNERS_NOTE] }, screenKey: "main", params: {}, onEffects: () => {}, onError: () => {}, me });
  return (await rendered(AppNode, { node: OWNERS_NOTE, path: "content/0" }, undefined, { provide: { [APP_SCREEN_KEY]: runtime } })).text;
};

describe("a part whose showIf is for the home's owners", () => {
  it("isn't drawn for a member", async () => {
    expect(await noteFor(MEMBER)).toBe("");
  });

  it("is drawn for the owner", async () => {
    expect(await noteFor(OWNER)).toBe("Only the home's owner sees this.");
  });
});

const SCREENS = ["tasks", "rota", "team"];
const definition = (team = {}) => ({
  home: "tasks",
  navigation: {
    items: [
      { screen: "tasks", label: "Tasks", icon: "list" },
      { screen: "rota", label: "Rota", icon: "event" },
      { screen: "team", label: "Team", icon: "person", ...team }
    ]
  },
  screens: Object.fromEntries(SCREENS.map((screen) => [screen, { content: [] }]))
});
const locationOf = (key) => ({ path: `/apps/chores/${key}`, query: {} });
// The router's link as a destination uses it (custom): its address and its move, nothing followed.
const RouterLink = defineComponent({
  name: "RouterLink",
  props: { to: { type: Object, required: true }, replace: { type: Boolean, default: false }, custom: { type: Boolean, default: false } },
  setup: (props, { slots }) => () => slots.default?.({ href: props.to.path, navigate: () => {} })
});
const destinationsFor = async (shown, me) => (await renderedWithPresses(AppNavigation, { definition: navigationFor(shown, me), screen: "tasks", trail: [], locationOf }, { clientWidth: 1280, components: { RouterLink } }))
  .drawn.filter((each) => each.name === "AppNavDestination").map((destination) => destination.props.label);

describe("a navigation item whose showIf is for the home's owners and admins", () => {
  const forManagers = definition({ showIf: '=me.role != "member"' });

  it("isn't one of a member's destinations", async () => {
    expect(await destinationsFor(forManagers, MEMBER)).toEqual(["Tasks", "Rota"]);
  });

  it("is one of the owner's destinations", async () => {
    expect(await destinationsFor(forManagers, OWNER)).toEqual(["Tasks", "Rota", "Team"]);
  });
});

describe("a navigation saved with no showIf", () => {
  it("shows a member every destination", async () => {
    expect(await destinationsFor(definition(), MEMBER)).toEqual(["Tasks", "Rota", "Team"]);
  });
});
