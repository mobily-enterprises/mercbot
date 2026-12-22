import { describe, expect, it, vi } from "vitest";
import { renderedWithPresses } from "./ssrPresses.js";

// An app's card (amazing mode, P8, plan item 24): what a long press on its bubble opens, on the shared dialog frame.
// Its actions are BotApp Center's own for an app (Rename, Picture, Keep as a bubble = the home's pin, Update, Remove,
// asked first) and the bar of open apps' (Keep beside the chats, Close), offered as BotApp Center offers them (renaming,
// pinning, updating and removing to the home's owners and admins), with Details said in the card. The requests and the
// dialogs it opens are BotApp Center's; here the requests are recorded and the dialogs are stand-ins.
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h } = await import("vue");
  return { VDialog: defineComponent({ name: "VDialog", inheritAttrs: false, setup: (_props, { slots }) => () => h("div", { class: "v-dialog" }, slots.default?.()) }) };
});
const server = vi.hoisted(() => ({ asked: [], refuse: false, changed: 0 }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.said || fallback,
  appsApi: {
    setPins: async (ids) => {
      server.asked.push(["setPins", ids]);
      if (server.refuse) throw Object.assign(new Error("refused"), { said: "Only the home's owners and admins can do that." });
      return { pins: ids };
    },
    removeApp: async (slug) => { server.asked.push(["removeApp", slug]); return {}; },
    setAppIcon: async (slug, look) => { server.asked.push(["setAppIcon", slug, look]); return {}; }
  }
}));
vi.mock("../../src/components/apps/usePinnedApps.js", () => ({ appsChanged: () => { server.changed += 1; } }));
const stub = vi.hoisted(() => async (name) => {
  const { defineComponent, h } = await import("vue");
  return { default: defineComponent({ name, inheritAttrs: false, setup: () => () => h("div", { "data-stub": name }) }) };
});
for (const name of ["AppRenameDialog", "AppIconPicker", "AppUpdateDialog"]) vi.doMock(`../../src/components/apps/${name}.vue`, () => stub(name));

const { appCardActions, appFacts } = await import("../../src/components/mercbot/appBubbles.js");
const { default: MercbotAppCard } = await import("../../src/components/mercbot/MercbotAppCard.vue");

const SHOP = {
  id: "a-shop", slug: "shop", name: "Shop", kind: "app", visibility: "internal", liveVersionId: "v3", draftVersionId: null,
  templateKey: "shop", forked: false, templateUpdate: { version: 4 }, updatedAt: "2026-12-21T09:00:00.000Z"
};
const bubbleOf = (app, marks = {}) => ({
  key: app.slug, slug: app.slug, id: app.id, name: app.name, icon: "apps", color: "#1565C0", picture: null,
  pinned: false, open: false, active: false, draft: false, update: Boolean(app.templateUpdate), label: app.name, app, ...marks
});
const titles = (actions) => actions.map((action) => action.title);

describe("what an app's card offers", () => {
  it("offers the home's owners and admins every action on a computer, an open app's Close among them", () => {
    expect(titles(appCardActions(SHOP, { canManage: true, pinned: true, open: true, update: true, computer: true }))).toEqual([
      "Rename", "Picture", "Stop keeping it as a bubble", "Update", "Keep beside the chats", "Close the app", "Remove", "Details"
    ]);
  });

  it("offers everyone else on a phone only its picture and details, as BotApp Center does", () => {
    expect(titles(appCardActions(SHOP, { canManage: false, pinned: false, open: false, update: true, computer: false }))).toEqual(["Picture", "Details"]);
  });

  it("never renames or removes a view", () => {
    expect(titles(appCardActions({ kind: "view" }, { canManage: true, pinned: false, open: false, update: false, computer: false }))).toEqual([
      "Picture", "Keep as a bubble", "Details"
    ]);
  });

  it("says in its details what the app is, where it came from and when it changed", () => {
    expect([
      appFacts(SHOP, Date.parse("2026-12-21T11:00:00.000Z")),
      appFacts({ kind: "app", visibility: "public", liveVersionId: null, draftVersionId: "d1", updatedAt: "2026-12-21T10:59:45.000Z" }, Date.parse("2026-12-21T11:00:00.000Z"))
    ]).toEqual([
      ["Internal: for the people in this home", "Made from a BotApp", "Has an update", "Changed 2 h ago"],
      ["Public: anyone with its address can use it", "Not published yet", "Changed just now"]
    ]);
  });
});

/** The card for `bubble`, open, after `drive`: what it drew and each thing it told the bubbles. */
async function card(bubble, { canManage = true, pins = ["a-cal"], drive = () => {} } = {}) {
  server.asked = [];
  const told = [];
  const shown = await renderedWithPresses(MercbotAppCard, {
    bubble, canManage, pins, computer: true,
    onClose: () => told.push("close"), onOpen: (opened) => told.push(`open ${opened.slug}`), onCloseApp: (slug) => told.push(`close-app ${slug}`),
    onBeside: (kept) => told.push(`beside ${kept.slug}`)
  }, { drive });
  return { ...shown, told };
}

describe("an app's card", () => {
  it("is a card named for the app, saying what it is to the person, with its actions and Open", async () => {
    const { drawn, text } = await card(bubbleOf(SHOP, { open: true, pinned: true }));
    const frame = drawn.find((each) => each.name === "MercbotDialogFrame");
    const items = drawn.filter((each) => each.name === "VListItem").map((each) => each.props.title);
    expect([frame.props.title, text.includes("Open · Kept as a bubble · Has an update"), items, text.includes("Open")]).toEqual([
      "Shop", true, ["Rename", "Picture", "Stop keeping it as a bubble", "Update", "Keep beside the chats", "Close the app", "Remove", "Details"], true
    ]);
  });

  it("keeps an app as a bubble for everyone by adding it to the home's pins, and says so", async () => {
    const { text, setup } = await card(bubbleOf(SHOP), { drive: (state) => state.act("pin") });
    expect([server.asked, text.includes("Shop floats as a bubble for everyone in the home."), setup.shown.pinned]).toEqual([
      [["setPins", ["a-cal", "a-shop"]]], true, true
    ]);
  });

  it("says in the server's words why keeping it as a bubble was refused", async () => {
    server.refuse = true;
    const { text } = await card(bubbleOf(SHOP), { drive: (state) => state.act("pin") });
    server.refuse = false;
    expect(text.includes("Only the home's owners and admins can do that.")).toBe(true);
  });

  it("opens BotApp Center's rename, picture and update for the app", async () => {
    const { drawn } = await card(bubbleOf(SHOP), { drive: (state) => ["rename", "picture", "update"].forEach((id) => state.act(id)) });
    const given = (name) => drawn.find((each) => each.name === name)?.attrs;
    expect([given("AppRenameDialog").app, given("AppIconPicker").open, given("AppUpdateDialog").app]).toEqual([
      { slug: "shop", name: "Shop" }, true, { slug: "shop", name: "Shop", forked: false }
    ]);
  });

  it("removes the app only once the person confirms, and closes it on this device", async () => {
    const { drawn, setup, told } = await card(bubbleOf(SHOP, { open: true }), {
      drive: async (state) => {
        state.act("remove");
        if (server.asked.length) throw new Error("removed before it was confirmed");
        await state.remove();
      }
    });
    const confirm = drawn.find((each) => each.name === "MercbotConfirmDialog");
    expect([confirm.props.title, setup.removeAsked, server.asked, told]).toEqual([
      "Remove Shop?", true, [["removeApp", "shop"]], ["close-app shop", "close"]
    ]);
  });

  it("shows its details in the card, and opens, closes or keeps the app beside the chats", async () => {
    const { text, told } = await card(bubbleOf(SHOP, { open: true }), {
      drive: (state) => {
        state.act("details");
        state.act("beside");
        state.act("close");
      }
    });
    expect([text.includes("Made from a BotApp"), told]).toEqual([true, ["beside shop", "close", "close-app shop", "close"]]);
  });
});
