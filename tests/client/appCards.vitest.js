import { createSSRApp, h, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppNode from "../../src/components/apps/AppNode.vue";
import { fileUrl } from "../../src/components/mercbot/filesApi.js";

// The library's cards, gallery and feed (D-177): a records piece's kinds that show a table's records as Material 3
// cards, picture tiles and a stream of entries. Each is AppList's plumbing (its rows, formulas, steps, headings and
// empty words) in its own layout.
const FERN = { path: "plants/fern.jpg", name: "fern.jpg", size: 2048, type: "image/jpeg" };
const PLANTS = [
  { id: 1, name: "Fern", note: "Likes shade", kind: "Foliage", room: "Kitchen", photo: FERN },
  { id: 2, name: "Aloe", note: "Water rarely", kind: "Succulent", room: "Bathroom", photo: null },
  { id: 3, name: "Basil", note: "Pinch the tops", kind: "Herb", room: "Kitchen", photo: null }
];
const FIELDS = [
  { key: "photo", type: "image" },
  { key: "posted", type: "datetime" },
  { key: "day", type: "date" }
];

/** Draws one part on a phone, taking `press` to the part's own bindings (as a tap does) before it is drawn. */
async function drawn(node, { rows = PLANTS, press = null } = {}) {
  const run = vi.fn(async () => ({ effects: [] }));
  const runtime = reactive({
    data: { all: rows },
    loading: new Set(),
    attention: {},
    lists: { all: { page: 1, sort: "", search: "", total: rows.length, capped: false } },
    screen: { content: [node], data: { all: { from: "plants" } } },
    showsPictures: true,
    run,
    // No screen value narrows its query: an empty list says its own words.
    filtering: () => [],
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    queryTable: () => null,
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: { fields: FIELDS } }),
    evaluate: (setting, scope = {}) => {
      const key = /^=row\.(\w+)$/u.exec(String(setting))?.[1];
      return key ? scope.values?.row?.[key] : setting;
    }
  });
  const app = createSSRApp({ render: () => h(AppNode, { node, path: "content/0" }) });
  app.provide(APP_SCREEN_KEY, runtime);
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: 390, clientHeight: 800 } }));
  const name = { cards: "AppCards", gallery: "AppGallery", feed: "AppFeed" }[node.type];
  if (press) {
    app.mixin({
      async serverPrefetch() {
        if (this.$.type.__name === name) await press(this.$.setupState);
      }
    });
  }
  const html = await renderToString(app);
  return { html, run };
}
const words = (html) => html.replace(/<!--.*?-->/gsu, "").replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
const count = (html, pattern) => html.match(pattern)?.length ?? 0;
const pictureSrc = (path) => fileUrl(null, path, { download: false, chat: null }).replaceAll("&", "&amp;");
const OPEN = [{ openScreen: "plant" }];

describe("cards", () => {
  const node = { type: "cards", rows: "=data.all", title: "=row.name", supporting: "=row.note", overline: "=row.kind", image: "=row.photo", empty: "No plants yet." };

  it("show each record's overline, title and supporting words", async () => {
    const { html } = await drawn(node);
    expect(count(html, /class="[^"]*\bapp-cards__card\b/gu)).toBe(3);
    expect(words(html)).toBe("Foliage Fern Likes shade Succulent Aloe Water rarely Herb Basil Pinch the tops");
  });

  it("draw a record's picture from its file's address, and no picture for a record without one", async () => {
    const { html } = await drawn(node);
    expect(count(html, /<img\b/gu)).toBe(1);
    expect(html).toContain(`src="${pictureSrc(FERN.path)}"`);
  });

  it("say the empty words when there are no records", async () => {
    const { html } = await drawn(node, { rows: [] });
    expect(words(html)).toBe("No plants yet.");
    expect(html).not.toContain("app-cards__card");
  });

  it("are a button named by the title when the part opens a record, and nothing to press when it doesn't", async () => {
    const opening = await drawn({ ...node, onOpen: OPEN });
    expect(count(opening.html, /role="button"/gu)).toBe(3);
    expect(opening.html).toContain('aria-label="Fern"');
    expect(opening.html).toContain('tabindex="0"');
    const still = await drawn(node);
    expect(still.html).not.toContain('role="button"');
  });

  it("run onOpen on the tapped record", async () => {
    const { run } = await drawn({ ...node, onOpen: OPEN }, { press: (setup) => setup.tapItem(PLANTS[1]) });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith("content/0/onOpen", { row: 2 });
  });

  it("run nothing on a tap when there is no onOpen", async () => {
    const { run } = await drawn(node, { press: (setup) => setup.tapItem(PLANTS[1]) });
    expect(run).not.toHaveBeenCalled();
  });

  it("put a heading over each group of records when they are grouped", async () => {
    const { html } = await drawn({ ...node, groupBy: "=row.room" });
    expect(count(html, /class="[^"]*\bapp-cards__heading\b/gu)).toBe(2);
    expect(words(html)).toBe("Kitchen Foliage Fern Likes shade Herb Basil Pinch the tops Bathroom Succulent Aloe Water rarely");
  });

  it("have no headings when they are not grouped", async () => {
    const { html } = await drawn(node);
    expect(html).not.toContain("app-cards__heading");
  });

  // D-328: a card's buttons, Material 3's card actions, the first `onCard` on the card and the rest in its menu.
  const WATER = [{ update: { record: "=row", set: { watered: true } } }];
  const acting = {
    ...node,
    actions: [
      { label: "Water", icon: "add", do: WATER },
      { label: "Move", do: WATER, showIf: "=row.photo" },
      { label: "Repot", do: WATER }
    ],
    onCard: 2
  };
  const pictured = PLANTS.map((plant) => ({ ...plant, photo: Boolean(plant.photo) }));

  it("show their first onCard buttons on each card, named with its title, those a showIf keeps, and the rest in a menu", async () => {
    const { html } = await drawn({ ...acting, image: undefined }, { rows: pictured });
    expect(count(html, /aria-label="Water: /gu)).toBe(3);
    expect(count(html, /aria-label="Move: /gu)).toBe(1);
    expect(html).toContain('aria-label="Move: Fern"');
    expect(count(html, /aria-label="More actions for /gu)).toBe(3);
  });

  it("show every button on the card, up to five, when the part doesn't say how many", async () => {
    const { html } = await drawn({ ...acting, onCard: undefined, actions: acting.actions.slice(0, 1) });
    expect(count(html, /aria-label="Water: /gu)).toBe(3);
    expect(html).not.toContain("More actions for");
  });

  it("run a pressed button's steps on its card's record, never opening it", async () => {
    const { run } = await drawn({ ...acting, onOpen: OPEN }, { press: (setup) => setup.press(setup.actions[2], PLANTS[1]) });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith("content/0/actions/2/do", { row: 2 });
  });

  // D-334: a card's button with `confirm` asks first, in words of its card's record, as a list item's menu item does.
  const asking = { ...acting, actions: [{ label: "Archive", do: [{ markObsolete: { record: "=row" } }], confirm: "=row.name" }, ...acting.actions.slice(1)] };

  it("ask a button's question first, in words of its card's record, and run nothing yet", async () => {
    let seen = null;
    const { run } = await drawn(asking, { press: (setup) => {
      setup.pick(setup.actions[0], PLANTS[1]);
      seen = { question: setup.question, label: setup.asking.action.label };
    } });
    expect([seen, run.mock.calls]).toEqual([{ question: "Aloe", label: "Archive" }, []]);
  });

  it("run a button's steps on its card's record once its question is confirmed", async () => {
    const { run } = await drawn(asking, { press: async (setup) => {
      setup.pick(setup.actions[0], PLANTS[1]);
      await setup.press(setup.asking.action, setup.asking.record);
    } });
    expect(run.mock.calls).toEqual([["content/0/actions/0/do", { row: 2 }]]);
  });

  it("run a button without a question at once", async () => {
    const { run } = await drawn(asking, { press: (setup) => setup.pick(setup.actions[2], PLANTS[0]) });
    expect(run.mock.calls).toEqual([["content/0/actions/2/do", { row: 1 }]]);
  });
});

describe("a gallery", () => {
  const node = { type: "gallery", rows: "=data.all", title: "=row.name", supporting: "=row.note", image: "=row.photo", empty: "No pictures yet." };

  it("shows each record's title and supporting words on its tile", async () => {
    const { html } = await drawn(node);
    expect(count(html, /class="[^"]*\bapp-gallery__tile\b/gu)).toBe(3);
    expect(words(html)).toBe("Fern Likes shade A Aloe Water rarely B Basil Pinch the tops");
  });

  it("leaves out the second line when the part has no supporting setting", async () => {
    const { html } = await drawn({ ...node, supporting: undefined });
    expect(html).not.toContain("app-gallery__supporting");
    expect(words(html)).not.toContain("Likes shade");
  });

  it("draws a picture from its file's address", async () => {
    const { html } = await drawn(node);
    expect(count(html, /<img\b/gu)).toBe(1);
    expect(html).toContain(`src="${pictureSrc(FERN.path)}"`);
  });

  it("shows a placeholder with the title's first letter for a record without a picture, never a broken image", async () => {
    const { html } = await drawn(node);
    const placeholders = [...html.matchAll(/<[^>]*class="[^"]*\bapp-gallery__placeholder\b[^"]*"[^>]*>(.*?)<\/div>/gsu)].map((match) => words(match[1]));
    expect(placeholders).toEqual(["A", "B"]);
  });

  it("says the empty words when there are no records", async () => {
    const { html } = await drawn(node, { rows: [] });
    expect(words(html)).toBe("No pictures yet.");
    expect(html).not.toContain("app-gallery__tile");
  });

  it("is a button named by the title when the part opens a record", async () => {
    const { html } = await drawn({ ...node, onOpen: OPEN });
    expect(count(html, /role="button"/gu)).toBe(3);
    expect(html).toContain('aria-label="Basil"');
  });

  it("runs onOpen on the tapped record", async () => {
    const { run } = await drawn({ ...node, onOpen: OPEN }, { press: (setup) => setup.tapItem(PLANTS[0]) });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith("content/0/onOpen", { row: 1 });
  });

  it("puts a heading over each group of records when they are grouped", async () => {
    const { html } = await drawn({ ...node, groupBy: "=row.room" });
    expect(count(html, /class="[^"]*\bapp-gallery__heading\b/gu)).toBe(2);
  });
});

describe("a feed", () => {
  const SAID = "Watered it well.\nThen turned the pot a quarter.";
  const ENTRIES = [
    { id: 11, who: "Mia", headline: "Fern", said: SAID, posted: "2026-11-12T09:30:00Z", day: "2026-11-12", photo: FERN },
    { id: 12, who: "Sam", headline: "Aloe", said: "Left alone.", posted: "2026-11-10T18:05:00Z", day: "2026-11-10", photo: null }
  ];
  const node = { type: "feed", rows: "=data.all", time: "posted", by: "=row.who", title: "=row.headline", text: "=row.said", empty: "Nothing posted." };
  // The viewer is in en-US and UTC (viewerDefaults.js): each entry's time as the feed writes it.
  const times = (html) => [...html.matchAll(/<time class="app-feed__time"[^>]*>([^<]*)<\/time>/gu)].map(([, shown]) => shown);

  it("shows each entry's by, time, title and text, in the order the rows come", async () => {
    const { html } = await drawn(node, { rows: ENTRIES });
    expect(count(html, /class="[^"]*\bapp-feed__entry\b/gu)).toBe(2);
    expect(words(html)).toBe(`M Mia 12 Nov 2026, 09:30 Fern ${SAID.replace("\n", " ")} S Sam 10 Nov 2026, 18:05 Aloe Left alone.`);
  });

  it("shows a datetime in friendly words, in the viewer's time zone", async () => {
    expect(times((await drawn(node, { rows: ENTRIES })).html)).toEqual(["12 Nov 2026, 09:30", "10 Nov 2026, 18:05"]);
  });

  it("shows a date as the person's locale writes it", async () => {
    expect(times((await drawn({ ...node, time: "day" }, { rows: ENTRIES })).html)).toEqual(["Nov 12, 2026", "Nov 10, 2026"]);
    // The same feed for a reader in Germany.
    const original = Date.prototype.toLocaleDateString;
    const german = vi.spyOn(Date.prototype, "toLocaleDateString").mockImplementation(function (_viewer, options) {
      return original.call(this, "de-DE", options);
    });
    try {
      expect(times((await drawn({ ...node, time: "day" }, { rows: ENTRIES })).html)).toEqual(["12.11.2026", "10.11.2026"]);
    } finally {
      german.mockRestore();
    }
  });

  it("shows the whole text, with its line breaks kept and nothing cut", async () => {
    const { html } = await drawn(node, { rows: ENTRIES });
    expect(html).toContain(`>${SAID}</p>`);
    expect(html).toContain("app-feed__text");
  });

  it("draws the entry's picture when the part has one, and the first letter of by without", async () => {
    const withPicture = await drawn({ ...node, image: "=row.photo" }, { rows: ENTRIES });
    expect(count(withPicture.html, /<img\b/gu)).toBe(1);
    expect(withPicture.html).toContain(`src="${pictureSrc(FERN.path)}"`);
    const without = await drawn(node, { rows: ENTRIES });
    expect(without.html).not.toContain("<img");
  });

  it("says the empty words when there are no entries", async () => {
    const { html } = await drawn(node, { rows: [] });
    expect(words(html)).toBe("Nothing posted.");
    expect(html).not.toContain("app-feed__entry");
  });

  it("is a button named by the title when the part opens an entry", async () => {
    const { html } = await drawn({ ...node, onOpen: OPEN }, { rows: ENTRIES });
    expect(count(html, /role="button"/gu)).toBe(2);
    expect(html).toContain('aria-label="Aloe"');
  });

  it("runs onOpen on the tapped entry", async () => {
    const { run } = await drawn({ ...node, onOpen: OPEN }, { rows: ENTRIES, press: (setup) => setup.tapItem(ENTRIES[1]) });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith("content/0/onOpen", { row: 12 });
  });
});
