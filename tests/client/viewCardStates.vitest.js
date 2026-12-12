import { h } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { rendered } from "./ssrRendered.js";

// A view in a chat (D-55): the card shows the top of it, live, but only once it has scrolled into sight; it takes the
// view's name and its version's summary as the view loads, and says the view was retired (D-62) once the view is
// missing. Whether the card is in sight is a stand-in the test moves, and the view's surface a stand-in that notes what
// it was given and, as it's drawn, says what the test has it say (loaded, or missing). The card starts watching as it's
// shown (onMounted, as the server render's prefetch).
vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal();
  const onMounted = (hook) => (vue.getCurrentInstance()?.type.__name === "MercbotViewCard" && globalThis.__ssrViewCard ? vue.onServerPrefetch(hook) : vue.onMounted(hook));
  return { ...vue, onMounted };
});
const watched = vi.hoisted(() => ({ onChange: null, stopped: 0 }));
const surface = vi.hoisted(() => ({ given: null, says: null }));
vi.mock("@/browser.js", () => ({
  watchElementVisible: (_element, onChange) => {
    watched.onChange = onChange;
    return () => (watched.stopped += 1);
  }
}));
// An ES module, as the card's async import of the surface takes its default.
vi.mock("../../src/components/apps/ViewSurface.vue", () => ({
  __esModule: true,
  default: {
    name: "ViewSurface",
    props: { slug: String, card: Boolean, shown: Boolean, visible: Boolean },
    emits: ["loaded", "missing"],
    setup: (props, { emit }) => {
      surface.given = { slug: props.slug, card: props.card, shown: props.shown, visible: props.visible };
      if (surface.says) emit(...surface.says);
      return () => h("span", { class: "view-surface" });
    }
  }
}));
const { default: MercbotViewCard } = await import("../../src/components/apps/MercbotViewCard.vue");
const MESSAGE = { body: { path: "weekly", title: "Weekly", summary: "Sales by week" } };

/**
 * The card drawn in a chat once `seen` (true, false: in sight, then out of it) has happened, its view saying `says`:
 * its words, what its view was given, and its own state after.
 */
async function card({ seen = [], says = null } = {}) {
  Object.assign(surface, { given: null, says });
  globalThis.__ssrViewCard = true;
  try {
    let state = null;
    const { html, text } = await rendered(MercbotViewCard, { message: MESSAGE }, (setup) => {
      state = setup;
      for (const now of seen) watched.onChange(now);
    });
    return { html, text, given: surface.given, state };
  } finally {
    delete globalThis.__ssrViewCard;
  }
}

describe("a view's card in a chat", () => {
  it("holds its view back while it hasn't been in sight", async () => {
    expect((await card()).given).toEqual({ slug: "weekly", card: true, shown: false, visible: false });
  });

  it("shows its view once it's in sight", async () => {
    expect((await card({ seen: [true] })).given).toEqual({ slug: "weekly", card: true, shown: true, visible: true });
  });

  it("keeps its view once seen, while it's out of sight", async () => {
    expect((await card({ seen: [true, false] })).given).toEqual({ slug: "weekly", card: true, shown: true, visible: false });
  });

  it("stops watching whether it's in sight once it's gone", () => {
    const mounted = bareMount(MercbotViewCard, { message: MESSAGE });
    const stopped = watched.stopped;
    mounted.unmount();
    expect(watched.stopped - stopped).toBe(1);
  });

  it("takes the view's name and its version's summary once the view loaded", async () => {
    const { state } = await card({ says: ["loaded", { app: { name: "Weekly sales" }, version: { summary: "Sales and refunds by week" } }] });
    expect([state.title, state.summary]).toEqual(["Weekly sales", "Sales and refunds by week"]);
  });

  it("keeps its summary when the view's version has none", async () => {
    const { state } = await card({ says: ["loaded", { app: { name: "Weekly sales" }, version: { summary: "" } }] });
    expect([state.title, state.summary]).toEqual(["Weekly sales", "Sales by week"]);
  });

  it("says the view was retired once its view is missing, in place of the view", async () => {
    const { state } = await card({ says: ["missing"] });
    const { html, text } = await rendered(MercbotViewCard, { message: MESSAGE }, (setup) => (setup.missing = state.missing));
    expect([state.missing, text, html.includes("view-surface")]).toEqual([true, "Weekly Sales by week This view was retired.", false]);
  });
});
