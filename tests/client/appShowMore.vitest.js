import { reactive } from "vue";
import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppNode from "../../src/components/apps/AppNode.vue";
import { wordsIn } from "./ssrRendered.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// Cards, a gallery and a feed (AppCards.vue, AppGallery.vue, AppFeed.vue, D-177) showing fewer records than their list
// holds each end with their own Show more row, as a list does: how many of how many they show, and Show more, which asks
// the screen for the next records and takes no second press while they come. The screen's runtime is a stand-in keeping
// each Show more asked of it.
const PLANTS = [{ id: 1, name: "Fern" }, { id: 2, name: "Aloe" }, { id: 3, name: "Basil" }];
const KINDS = [
  ["cards", { type: "cards", rows: "=data.all", title: "=row.name" }],
  ["a gallery", { type: "gallery", rows: "=data.all", title: "=row.name" }],
  ["a feed", { type: "feed", rows: "=data.all", title: "=row.name" }]
];

async function draw(node, { extending = false } = {}) {
  const asked = [];
  const runtime = reactive({
    data: { all: PLANTS },
    loading: new Set(),
    attention: {},
    refusals: {},
    lists: { all: { page: 1, sort: "", search: "", total: 250, capped: false, extending } },
    screen: { content: [node], data: { all: { from: "plants" } } },
    showMore: (name) => asked.push(name),
    filtering: () => [],
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    queryTable: () => null,
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: { fields: [] } }),
    evaluate: (setting, scope = {}) => {
      const key = /^=row\.(\w+)$/u.exec(String(setting))?.[1];
      return key ? scope.values?.row?.[key] : setting;
    }
  });
  return { asked, ...(await renderedWithPresses(AppNode, { node, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime }, clientWidth: 390 })) };
}

describe.each(KINDS)("%s showing fewer records than its list holds", (_kind, node) => {
  it("says how many of how many it shows", async () => {
    expect(wordsIn((await draw(node)).html, /role="status"/u)).toEqual(["3 of 250"]);
  });

  it("Show more asks the screen for more of its list, once", async () => {
    const { drawn, asked } = await draw(node);
    pressOf(drawn, "VBtn", "Show more")();
    expect(asked).toEqual(["all"]);
  });

  it("Show more asks nothing while more are coming", async () => {
    const { drawn, asked } = await draw(node, { extending: true });
    pressOf(drawn, "VBtn", "Show more")();
    expect(asked).toEqual([]);
  });
});
