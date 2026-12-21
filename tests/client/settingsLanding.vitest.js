import { describe, expect, it, vi } from "vitest";
import { attributes, rendered, textOf } from "./ssrRendered.js";

// Where Settings lands and how its main screen closes (the owner's phone testing, 7 Dec): opened without a section (the
// account menu's Settings, its shortcut, a bare ?settings) it shows All settings, the list of sections with none chosen;
// a link that names a section shows that section. All settings has its own Close settings at every width: on a phone
// the list was the one screen without a close. Vuetify's dialog is a stand-in drawing its content in place, and the
// icon buttons stand-ins recording what a click on each does, by its name.
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h } = await import("vue");
  return { VDialog: defineComponent({ name: "VDialog", setup: (_props, { slots }) => () => h("div", { class: "v-dialog" }, slots.default?.()) }) };
});
const clicks = vi.hoisted(() => new Map());
vi.mock("../../src/components/mercbot/MercbotIconButton.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return {
    default: defineComponent({
      name: "MercbotIconButton",
      props: { label: { type: String, default: "" } },
      setup: (props, { attrs }) => () => {
        clicks.set(props.label, attrs.onClick);
        return h("button", { type: "button", "aria-label": props.label });
      }
    })
  };
});
vi.mock("vue-router", () => ({ RouterLink: {}, useRoute: () => ({ query: {} }), useRouter: () => ({ push: async () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => () => {} }));
// Each section's own content, which isn't what's tested here, is nothing.
const none = vi.hoisted(() => ({ __esModule: true, default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotSettingsGeneral.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotSettingsUsage.vue", () => none);
const { default: MercbotSettingsDialog } = await import("../../src/components/mercbot/MercbotSettingsDialog.vue");

const PHONE = 390;
const COMPUTER = 1280;

/** Settings open at `section` ("" for none) in a window `width` wide, for an owner of the home: its headings, its list's rows and which is chosen. */
async function settingsAt(width, section, onClose = () => {}) {
  clicks.clear();
  const props = { modelValue: true, manages: true, "onUpdate:modelValue": onClose };
  if (section !== undefined) props.section = section;
  const { html } = await rendered(MercbotSettingsDialog, props, () => {}, { clientWidth: width, clientHeight: 800 });
  const nav = html.match(/<nav[^>]*aria-label="Settings sections"[^>]*>([\s\S]*?)<\/nav>/u);
  const rows = nav ? [...nav[1].matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/gu)] : [];
  return {
    headings: [...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/gu)].map(([, words]) => textOf(words)),
    listed: rows.length,
    chosen: rows.filter(([, opening]) => attributes(opening)["aria-current"] === "page").map(([, , words]) => textOf(words)),
    text: textOf(html)
  };
}

describe("Settings opened without a section", () => {
  it("shows All settings on a phone: the list of sections, none chosen, and no section", async () => {
    const shown = await settingsAt(PHONE, "");
    expect([shown.headings, shown.listed, shown.chosen]).toEqual([["All settings"], 13, []]);
  });

  it("shows All settings on a computer: the list with none chosen, beside a line saying to choose one", async () => {
    const shown = await settingsAt(COMPUTER, "");
    expect([shown.headings, shown.listed, shown.chosen]).toEqual([["All settings"], 13, []]);
    expect(shown.text).toContain("Choose a section to see and change its settings.");
  });

  it("shows All settings when nothing names a section at all", async () => {
    const shown = await settingsAt(PHONE, undefined);
    expect([shown.headings, shown.listed, shown.chosen]).toEqual([["All settings"], 13, []]);
  });
});

describe("Settings opened at a section", () => {
  it("shows that section alone on a phone", async () => {
    const shown = await settingsAt(PHONE, "usage");
    expect([shown.headings, shown.listed]).toEqual([["Spending"], 0]);
  });

  it("shows that section on a computer, chosen in the list beside it", async () => {
    const shown = await settingsAt(COMPUTER, "usage");
    expect([shown.headings, shown.listed, shown.chosen]).toEqual([["Spending"], 13, ["Spending"]]);
  });
});

describe("All settings' Close settings", () => {
  for (const [width, at] of [[PHONE, "a phone"], [COMPUTER, "a computer"]]) {
    it(`is there on ${at}, and closes Settings`, async () => {
      const closed = [];
      const shown = await settingsAt(width, "", (value) => closed.push(value));
      expect([shown.headings, [...clicks.keys()]]).toEqual([["All settings"], ["Close settings"]]);
      clicks.get("Close settings")();
      expect(closed).toEqual([false]);
    });
  }
});
