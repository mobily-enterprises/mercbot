import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it, vi } from "vitest";

// The app's tooltip opens only where there's hover: on a phone or a tablet a tap counted as hovering opened it, and with
// no mouse to leave it stayed over the screen ("Your chats", the person, 29 Nov).
const media = vi.hoisted(() => ({ hoverNone: false, disabled: null }));
vi.mock("@/browser.js", () => ({ pageMatchesMedia: (query) => query === "(hover: none)" && media.hoverNone }));
// Vuetify's tooltip, as the app's is given it.
vi.mock("vuetify/components/VTooltip", async () => {
  const { defineComponent } = await import("vue");
  return {
    VTooltip: defineComponent({
      props: { disabled: { type: Boolean, default: false } },
      setup: (props) => () => {
        media.disabled = props.disabled;
        return null;
      }
    })
  };
});

/** The `disabled` Vuetify's tooltip is given, on a device with hover or without. */
async function disabledOn({ hoverNone }) {
  media.hoverNone = hoverNone;
  vi.resetModules();
  const { default: MercbotTooltip } = await import("../../src/components/mercbot/MercbotTooltip.vue");
  media.disabled = null;
  await renderToString(createSSRApp({ render: () => h(MercbotTooltip, { text: "Your chats" }, { default: () => h("button") }) }));
  return media.disabled;
}

describe("the app's tooltip", () => {
  it("is off on a device without hover (a phone or a tablet)", async () => {
    expect(await disabledOn({ hoverNone: true })).toBe(true);
  });

  it("opens where there's a mouse", async () => {
    expect(await disabledOn({ hoverNone: false })).toBe(false);
  });
});
