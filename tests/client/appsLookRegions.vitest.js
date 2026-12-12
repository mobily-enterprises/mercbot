import { describe, expect, it, vi } from "vitest";
import { promiseSteps } from "./settle.js";
import { attributes, rendered, textOf } from "./ssrRendered.js";

// BotApp Center's Look tab (AppsLook.vue) is two named regions, the look itself and its Preview, so a screen reader tells
// the look's own Save from the Save of the app the preview pretends to be. The look route is a stand-in; the tab reads
// the look as it's shown (onMounted, as the server render's prefetch).
vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal();
  const onMounted = (hook) => (vue.getCurrentInstance()?.type.__name === "AppsLook" ? vue.onServerPrefetch(hook) : vue.onMounted(hook));
  return { ...vue, onMounted };
});
vi.mock("../../src/components/apps/AppTheme.vue", () => ({ default: { setup: (_props, { slots }) => () => slots.default?.() } }));
vi.mock("../../src/theme/palettes.js", () => ({ APP_SWATCHES: ["#1E5BD8"] }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    theme: async () => ({ theme: { color: "#1E5BD8", mode: "light", font: "system", corners: "soft", density: "comfortable", logo: null }, timeZone: "UTC", canManage: true })
  }
}));
const { default: AppsLook } = await import("../../src/components/apps/AppsLook.vue");

describe("the Look tab's two parts", () => {
  it("are regions named for the home's look and the Preview, each with its own Save", async () => {
    const { html } = await rendered(AppsLook, {}, () => promiseSteps());
    const regions = [...html.matchAll(/<section([^>]*)>([\s\S]*?)<\/section>/gu)].map(([, opening, inside]) => {
      const { "aria-label": label, "aria-labelledby": labelledBy } = attributes(opening);
      const name = label ?? textOf(new RegExp(`<div[^>]*id="${labelledBy}"[^>]*>([^<]*)</div>`, "u").exec(inside)?.[1]);
      const saves = [...inside.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].filter(([, words]) => textOf(words) === "Save").length;
      return [name, saves];
    });
    expect(regions).toEqual([["How this home's apps look", 1], ["Preview", 1]]);
  });
});
