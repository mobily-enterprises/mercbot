import { describe, expect, it, vi } from "vitest";
import { keysIn, menuKeys, menusIn } from "./menuPattern.js";
import { renderedWithPresses } from "./ssrPresses.js";
import { attributes } from "./ssrRendered.js";

// The home switcher (MercbotHomeSwitcher.vue, D-36) as a screen reader and the keyboard meet it (docs/ui-style.md,
// "Menus"): the switcher opens a menu named by it, whose homes are a group named Your homes of choices, the one the
// person is in checked, then Create a home; a copy with invitations on heads it with a group named Invitations of each
// invitation's Reject and Accept. The arrows walk every item, invitations and homes alike. Vuetify's menu is drawn in
// place, open; the person's homes and invitations are stand-ins.
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
const world = vi.hoisted(() => ({ invitations: [] }));
vi.mock("../../src/components/mercbot/homesApi.js", async (original) => {
  const { computed, ref } = await import("vue");
  const homes = ref([
    { id: "1", slug: "casa", name: "Sam's home", role: "owner" },
    { id: "4", slug: "tony", name: "Tonymobily's home", role: "owner" }
  ]);
  return {
    ...(await original()),
    useHomes: () => ({ homes, current: computed(() => homes.value[0]), load: async () => {} }),
    useInvitations: () => ({
      invitations: computed(() => world.invitations),
      line: computed(() => (world.invitations.length ? "Corner shop invited you" : "")),
      answering: ref(null),
      refusals: ref({}),
      loadInvitations: async () => {},
      answerInvitation: async () => true
    })
  };
});
vi.mock("vue-router", () => ({ useRouter: () => ({ push: async () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/mercbot/MercbotNewHomeDialog.vue", () => ({ default: { render: () => null } }));
const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { default: MercbotHomeSwitcher } = await import("../../src/components/mercbot/MercbotHomeSwitcher.vue");

const SHOP = { id: "3", token: "token-3", slug: "shop", name: "Corner shop", role: "member" };

/** The switcher in Sam's home, open, with `invitations`: its HTML and what it drew. */
async function opened(invitations = []) {
  world.invitations = invitations;
  setCurrentHome("casa");
  return renderedWithPresses(MercbotHomeSwitcher, {});
}

/** Each element with `role` in `html`: [its role, its name, by aria-label or the words its aria-labelledby names]. */
function groups(html) {
  return [...html.matchAll(/<[\w-]+\s[^>]*role="group"[^>]*>/gu)].map(([tag]) => {
    const found = attributes(tag);
    const named = found["aria-labelledby"] ? new RegExp(`id="${found["aria-labelledby"]}"[^>]*>([^<]*)<`, "u").exec(html)?.[1] : found["aria-label"];
    return named;
  });
}

describe("the home switcher's menu", () => {
  it("is a menu named by the switcher, the homes choices with the one the person is in checked, then Create a home", async () => {
    const { html } = await opened();
    expect(menusIn(html)).toEqual([{
      name: "Home: Sam's home. Switch home",
      opener: ["menu", "false"],
      items: [["menuitemradio", "S Sam's home", "true"], ["menuitemradio", "T Tonymobily's home", "false"], ["menuitem", "Create a home"]]
    }]);
  });

  it("holds the homes in a group named Your homes", async () => {
    expect(groups((await opened()).html)).toEqual(["Your homes"]);
  });

  it("heads it with a group named Invitations of each invitation's Reject and Accept, menu items", async () => {
    const { html } = await opened([SHOP]);
    expect(menusIn(html)[0].items.slice(0, 2)).toEqual([["menuitem", "Reject"], ["menuitem", "Accept"]]);
    expect(groups(html)).toEqual(["Invitations", "Your homes"]);
  });

  it("moves with the arrows over every item, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    const { drawn } = await opened([SHOP]);
    expect(keysIn(drawn, 5)).toEqual(menuKeys(5));
  });
});
