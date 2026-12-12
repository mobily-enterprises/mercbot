import { describe, expect, it, vi } from "vitest";
import MercbotTemplateTag from "../../src/components/mercbot/MercbotTemplateTag.vue";
import { elements, rendered, textOf } from "./ssrRendered.js";

// A bot's template tag (D-98) before the bot has a template: "setting up", outlined as something still to come, named
// for a screen reader, and saying on hover that it's finding out what it's for. The tooltip is a stand-in noting its
// words.

const tooltip = vi.hoisted(() => ({ texts: [] }));
vi.mock("../../src/components/mercbot/MercbotTooltip.vue", async () => {
  const { defineComponent } = await import("vue");
  return {
    default: defineComponent({
      props: { text: { type: String, default: "" } },
      setup: (props, { slots }) => {
        tooltip.texts.push(props.text);
        return () => slots.default?.({ props: {} });
      }
    })
  };
});

describe("a bot with no template yet", () => {
  it("shows the setting up tag, named and outlined as still to come", async () => {
    const { html } = await rendered(MercbotTemplateTag, { bot: { template: null } });
    const [tag] = elements(html, /class="mb-ttag /u);
    expect([textOf(html), tag["aria-label"], tag.class.split(" ").includes("mb-ttag--waiting")]).toEqual(["setting up", "Template: setting up", true]);
  });

  it("says on hover it's finding out what it's for", async () => {
    tooltip.texts = [];
    await rendered(MercbotTemplateTag, { bot: { template: null } });
    expect(tooltip.texts).toEqual(["No template yet: it's finding out what it's for."]);
  });
});
