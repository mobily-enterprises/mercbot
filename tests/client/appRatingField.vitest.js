import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { renderedWithPresses, pressOf } from "./ssrPresses.js";

// A rating field (D-334) is drawn as stars: a form's are Vuetify's rating, as many stars as the field has (its max, 5
// when it has none, as a rating stored before it took a max), tapped to rate and tapped again to clear; a record's page
// reads its stars, filled then empty, named for a screen reader as "4 of 7 stars". The screen's runtime is a stand-in.
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: {}, errorText: (error, fallback) => error?.message || fallback }));
vi.mock("../../src/components/apps/AppNode.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/RecordFileField.vue", () => ({ default: { render: () => null } }));
const { default: AppForm } = await import("../../src/components/apps/AppForm.vue");
const { default: AppField } = await import("../../src/components/apps/AppField.vue");

const REVIEWS = {
  id: "t1",
  key: "reviews",
  label: "Reviews",
  fields: [
    { key: "score", label: "Score", type: "rating", options: { max: 7 } },
    // A rating as one stored before it took a max of its own.
    { key: "stars", label: "Stars", type: "rating", options: {} }
  ]
};
const runtime = (record = null) => ({
  data: { one: record },
  loading: new Set(),
  people: [],
  forms: new Map(),
  referenced: () => null,
  queryTable: () => REVIEWS,
  tableNamed: () => REVIEWS,
  evaluate: (setting) => setting
});

const form = (fields) => renderedWithPresses(AppForm, { node: { type: "form", table: "reviews", fields }, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime() } });
const ratings = (drawn) => drawn.filter((each) => each.name === "VRating").map((each) => Number(each.props.length));
const page = (record, key) => renderedWithPresses(AppField, { node: { type: "field", label: "Score", value: `=data.one.${key}` } }, { provide: { [APP_SCREEN_KEY]: runtime(record) } });

describe("a rating field in a form", () => {
  it("is drawn as stars, as many as its max", async () => {
    expect(ratings((await form(["score"])).drawn)).toEqual([7]);
  });

  it("has 5 stars when it has no max", async () => {
    expect(ratings((await form(["stars"])).drawn)).toEqual([5]);
  });

  it("is labelled with its field's name", async () => {
    expect((await form(["score"])).text).toContain("Score");
  });

  it("takes the stars tapped as its value", async () => {
    const { drawn, setup } = await form(["score"]);
    pressOf(drawn, "VRating", undefined, "onUpdate:modelValue")(4);
    expect(setup.draft.score).toBe(4);
  });

  it("is empty again when its star is tapped again", async () => {
    const { drawn, setup } = await form(["score"]);
    pressOf(drawn, "VRating", undefined, "onUpdate:modelValue")(4);
    pressOf(drawn, "VRating", undefined, "onUpdate:modelValue")(0);
    expect(setup.draft.score).toBe(null);
  });
});

describe("a rating field on a record's page", () => {
  it("reads as its stars, named for a screen reader", async () => {
    const { html } = await page({ id: "1", score: 4 }, "score");
    expect(html).toMatch(/role="img" aria-label="4 of 7 stars"/u);
  });

  it("fills as many stars as its value, the rest empty", async () => {
    const { drawn } = await page({ id: "1", score: 4 }, "score");
    expect(drawn.filter((each) => each.name === "VIcon").map((each) => each.props.icon)).toEqual(["$ratingFull", "$ratingFull", "$ratingFull", "$ratingFull", "$ratingEmpty", "$ratingEmpty", "$ratingEmpty"]);
  });

  it("says Not set for a record from before its table had it", async () => {
    const { text } = await page({ id: "1" }, "score");
    expect(text).toBe("Score Not set");
  });
});
