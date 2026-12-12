import { describe, expect, it, vi } from "vitest";
import { attributes, buttonNamed } from "./ssrRendered.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// Add bots' Describe what you need (D-109): Suggest bots, or Enter in the box, asks Mercbot for a plan from 1 to 600
// characters that aren't all spaces, trimmed; anything else asks nothing. While Mercbot suggests, the button says so and
// nothing more is asked. The box's placeholder is a home with only its main bot's example, or a home with more's
// question of what's missing. v-pending is a browser's.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
const { default: MercbotDescribeBox } = await import("../../src/components/mercbot/MercbotDescribeBox.vue");

const ENTER = { key: "Enter", altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, preventDefault() {}, stopPropagation() {} };

/** The box holding `words`: its HTML, and what Enter in it suggested. */
async function box(words, props = {}) {
  const suggested = [];
  const shown = await renderedWithPresses(MercbotDescribeBox, { modelValue: words, onSuggest: (asked) => suggested.push(asked), ...props });
  pressOf(shown.drawn, "VTextarea", undefined, "onKeydown")(ENTER);
  return { html: shown.html, suggested, setup: shown.setup };
}
const placeholder = (html) => attributes(html.match(/<textarea[^>]*id="mb-describe-words"[^>]*>/u)[0]).placeholder;

describe("Suggest bots", () => {
  it("asks with the words typed, trimmed, on Enter", async () => {
    expect((await box("  I run a bakery with three staff  ")).suggested).toEqual(["I run a bakery with three staff"]);
  });

  it("asks with 600 characters", async () => {
    expect((await box("a".repeat(600))).suggested).toEqual(["a".repeat(600)]);
  });

  it("asks nothing from spaces alone, its button unavailable", async () => {
    const { html, suggested } = await box("   ");
    expect([suggested, "disabled" in buttonNamed(html, "Suggest bots")]).toEqual([[], true]);
  });

  it("asks nothing from more than 600 characters, its button unavailable", async () => {
    const { html, suggested, setup } = await box("a".repeat(601));
    setup.suggest();
    expect([suggested, "disabled" in buttonNamed(html, "Suggest bots")]).toEqual([[], true]);
  });

  it("says Suggesting… and asks nothing more while Mercbot suggests", async () => {
    const { html, suggested, setup } = await box("I run a bakery", { busy: true });
    setup.suggest();
    expect([suggested, Boolean(buttonNamed(html, "Suggesting…"))]).toEqual([[], true]);
  });
});

describe("Describe what you need's placeholder", () => {
  it("gives an example in a home with only its main bot", async () => {
    expect(placeholder((await box("")).html)).toBe("For example, I run a dog-grooming salon with two staff");
  });

  it("asks what's missing in a home with more bots", async () => {
    expect(placeholder((await box("", { more: true })).html)).toBe("What's missing? For example, help with payroll");
  });
});
