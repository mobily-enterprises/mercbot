import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it } from "vitest";
import MercbotSwitch from "../../src/components/mercbot/MercbotSwitch.vue";
import { rendered } from "./ssrRendered.js";

// A settings switch that's disabled, for good or while its change saves, reads as disabled to a screen reader
// (aria-disabled) and keeps its place in the keyboard's order: it has no disabled attribute, which would drop the
// keyboard's focus to the page as soon as it's set. A press (a click, or Space or Enter, which the button turns into one)
// turns an enabled switch over and does nothing to a disabled one; its look is the browser's to show
// (installed-app.spec.ts, notifications).
const render = (props) => renderToString(createSSRApp({ render: () => h(MercbotSwitch, { label: "Quiet hours", ...props }) }));

describe("a settings switch", () => {
  it("disabled, reads as disabled and stays focusable", async () => {
    const html = await render({ disabled: true, modelValue: true });
    expect(html).toMatch(/role="switch"/u);
    expect(html).toMatch(/aria-checked="true"/u);
    expect(html).toMatch(/aria-disabled="true"/u);
    expect(html).not.toMatch(/\sdisabled(=|\s|>)/u);
  });

  it("enabled, says nothing of being disabled", async () => {
    const html = await render({ modelValue: false });
    expect(html).toMatch(/aria-checked="false"/u);
    expect(html).not.toMatch(/aria-disabled|\sdisabled(=|\s|>)/u);
  });
});

describe("pressing a settings switch", () => {
  /** What the switch asks its page to set, after one press. */
  async function pressed(props) {
    const set = [];
    await rendered(MercbotSwitch, { label: "Quiet hours", ...props, "onUpdate:modelValue": (value) => set.push(value) }, (setup) => setup.toggle());
    return set;
  }

  it("turns an enabled switch on", async () => {
    expect(await pressed({ modelValue: false })).toEqual([true]);
  });

  it("turns an enabled switch off", async () => {
    expect(await pressed({ modelValue: true })).toEqual([false]);
  });

  it("does nothing to a disabled switch", async () => {
    expect(await pressed({ modelValue: false, disabled: true })).toEqual([]);
  });
});
