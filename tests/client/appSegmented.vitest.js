import { readFileSync } from "node:fs";
import { reactive } from "vue";
import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A segmented button (AppSegmented.vue, Material 3): one of two to five options chosen on a screen, side by side, the
// chosen one filled and marked with a check, its value kept in the screen value it is bound to (which starts at one of
// them: the save check holds it to that). A screen reader hears the group by its label and each option pressed or not.
// The screen's runtime is a stand-in.
const { default: AppSegmented } = await import("../../src/components/apps/AppSegmented.vue");
const NODE = { type: "segmented", label: "View", bind: "state.view", options: [{ value: "week", label: "Week", icon: "calendar" }, { value: "month", label: "Month" }, { value: "year", label: "Year" }] };

async function draw() {
  const runtime = reactive({ state: { view: "month" }, evaluate: (setting) => setting });
  return { runtime, ...(await renderedWithPresses(AppSegmented, { node: NODE, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime } })) };
}

describe("a segmented button", () => {
  it("draws its options side by side, one outlined group that always has one chosen", async () => {
    const { drawn } = await draw();
    const group = drawn.find((each) => each.name === "VBtnToggle");
    expect([group.props.variant, group.props.divided, group.props.mandatory, drawn.filter((each) => each.name === "VBtn").map((each) => each.words)]).toEqual(["outlined", true, true, ["Week", "Month", "Year"]]);
  });

  it("marks the chosen option with a check, and the others with their own icon or none", async () => {
    const { drawn } = await draw();
    expect(drawn.filter((each) => each.name === "VBtn").map((each) => each.props.prependIcon)).toEqual(["$calendar", "$check", undefined]);
  });

  it("keeps the option chosen in its screen value", async () => {
    const { drawn, runtime } = await draw();
    pressOf(drawn, "VBtnToggle", undefined, "onUpdate:modelValue")("year");
    expect(runtime.state.view).toBe("year");
  });

  it("is a group named by its label, each option saying whether it is the one chosen", async () => {
    const { html } = await draw();
    const group = /<div[^>]*class="[^"]*\bv-btn-toggle\b[^"]*"[^>]*>/u.exec(html)?.[0] ?? "";
    expect([/ role="group"/u.test(group), / aria-label="View"/u.test(group), [...html.matchAll(/aria-pressed="(\w+)"/gu)].map(([, pressed]) => pressed)]).toEqual([true, true, ["false", "true", "false"]]);
  });

  it("is 40px high, its chosen option on the secondary container", () => {
    const source = readFileSync(new URL("../../src/components/apps/AppSegmented.vue", import.meta.url), "utf8");
    const rule = (selector) => new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")} \\{([^}]*)\\}`, "u").exec(source)?.[1].replace(/\s+/gu, " ").trim();
    expect([rule(".app-segmented"), rule(".app-segmented :deep(.v-btn--active)")]).toEqual([
      "height: 40px; border-color: rgb(var(--v-theme-outline));",
      "background: rgb(var(--v-theme-secondary-container)); color: rgb(var(--v-theme-on-secondary-container));"
    ]);
  });
});
