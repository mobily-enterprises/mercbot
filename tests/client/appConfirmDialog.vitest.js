import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A button's confirmation on an app's screen (AppConfirm.vue) is Material 3's basic dialog at every width: at most 560px
// wide and never full screen, even on a phone, no Close, its question as its headline, and at its foot on the right
// Cancel then the button's own label as text buttons, the confirmation in error when the button's steps put a record
// away. On the server Vuetify's overlays render nothing: the dialog here renders its content in place, as it does once
// open, saying whether it fills the screen and how wide it may be.
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h } = await import("vue");
  return {
    VDialog: defineComponent({
      name: "VDialog",
      props: { fullscreen: { type: Boolean, default: false }, maxWidth: { type: [Number, String], default: undefined } },
      setup: (props, { slots }) => () => h("div", { class: ["v-dialog", { "v-dialog--fullscreen": props.fullscreen }], "data-max-width": props.maxWidth }, slots.default?.())
    })
  };
});
const { default: AppNode } = await import("../../src/components/apps/AppNode.vue");

const REMOVE = { type: "button", label: "Remove this item", confirm: "Remove it?", do: [{ markObsolete: { record: "=data.item" } }] };
const ARCHIVE = { type: "button", label: "Archive", confirm: "Archive it?", do: [{ notify: "Archived" }] };

async function draw(node) {
  const runs = [];
  const runtime = { busy: { value: false }, evaluate: (setting) => setting, run: (steps, input) => runs.push([steps, input]) };
  return { runs, ...(await renderedWithPresses(AppNode, { node, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime }, clientWidth: 390 })) };
}
/** The confirmation's own HTML: from its dialog to the end. */
const dialogOf = (html) => html.slice(html.indexOf('<div class="v-dialog'));

describe("a button's confirmation on a phone", () => {
  it("is a basic dialog at most 560px wide, never full screen", async () => {
    const dialog = dialogOf((await draw(REMOVE)).html);
    expect([dialog.includes("v-dialog--fullscreen"), /data-max-width="560"/u.test(dialog)]).toEqual([false, true]);
  });

  it("has no Close", async () => {
    expect(dialogOf((await draw(REMOVE)).html)).not.toContain('aria-label="Close"');
  });

  it("is headed by its question, which names it", async () => {
    const dialog = dialogOf((await draw(REMOVE)).html);
    const id = /aria-labelledby="([^"]+)"/u.exec(dialog)?.[1];
    expect(new RegExp(`<h2 class="app-confirm__headline mb-text-22" id="${id}">([^<]*)</h2>`, "u").exec(dialog)?.[1]).toBe("Remove it?");
  });
});

describe("a button's confirmation's actions", () => {
  it("are Cancel then the button's label, text buttons at its foot, the confirmation in error when it puts a record away", async () => {
    const { drawn, html } = await draw(REMOVE);
    const foot = drawn.filter((each) => each.name === "VBtn").slice(1);
    expect(foot.map((each) => [each.words, each.props.variant, each.props.color ?? null])).toEqual([["Cancel", "text", null], ["Remove this item", "text", "error"]]);
    expect(dialogOf(html)).toContain('class="app-confirm__actions"');
  });

  it("confirm in the primary colour when the steps put nothing away", async () => {
    const { drawn } = await draw(ARCHIVE);
    expect(drawn.filter((each) => each.name === "VBtn").slice(1).map((each) => each.props.color ?? null)).toEqual([null, "primary"]);
  });

  it("run the button's steps once when confirmed", async () => {
    const { drawn, runs } = await draw(REMOVE);
    pressOf(drawn, "AppConfirm", undefined, "onConfirm")();
    expect(runs).toEqual([["content/0/do", { row: null }]]);
  });
});
