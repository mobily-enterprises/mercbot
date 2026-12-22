import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppList from "../../src/components/apps/AppList.vue";
import { keepsLeadingSlot } from "../../src/components/apps/appListItems.js";
import { rendered } from "./ssrRendered.js";
import { rule, stylesOf } from "./componentStyles.js";

// A list without a leading part keeps the leading slot so its words line up with a list's beside it (Material 3's one
// keyline): only with the lists in its own container (the same dialog or tab, or the screen outside them), and as wide as
// what it lines up with, 40px beside an avatar or a life ring, 24px beside an icon or a checkbox.

const plain = { type: "list", rows: "=data.all", title: "=row.name" };
const checklist = { ...plain, leading: { checkbox: { checked: "=row.done", do: [{ notify: "Got it" }] } } };
const icons = { ...plain, leading: { icon: "box" } };
const avatars = { ...plain, leading: { avatar: "=row.name" } };
const rings = { ...plain, life: { used: "=row.used", label: "=row.life" } };
const dialog = (content) => ({ type: "dialog", name: "edit", title: "Edit", content });
const tabs = (...pages) => ({ type: "tabs", tabs: pages.map((content, index) => ({ title: `Page ${index + 1}`, content })) });

describe("a list's leading slot", () => {
  it("is 40 wide beside a list with avatars", () => {
    expect(keepsLeadingSlot(plain, "content/1", [avatars, plain])).toBe(40);
  });

  it("is 40 wide beside a list with life rings", () => {
    expect(keepsLeadingSlot(plain, "content/1", [rings, plain])).toBe(40);
  });

  it("is 24 wide beside a list with icons or checkboxes", () => {
    expect([keepsLeadingSlot(plain, "content/1", [icons, plain]), keepsLeadingSlot(plain, "content/1", [checklist, plain])]).toEqual([24, 24]);
  });

  it("is kept by no list when none beside it has a leading part", () => {
    expect(keepsLeadingSlot(plain, "content/1", [plain, plain])).toBe(0);
  });

  it("in a dialog, ignores the screen's lists outside it", () => {
    expect(keepsLeadingSlot(plain, "content/1/content/0", [checklist, dialog([plain])])).toBe(0);
  });

  it("in a dialog, lines up with a list beside it in that dialog", () => {
    expect(keepsLeadingSlot(plain, "content/1/content/1", [plain, dialog([avatars, plain])])).toBe(40);
  });

  it("in a dialog, ignores another dialog's lists", () => {
    expect(keepsLeadingSlot(plain, "content/2/content/0", [plain, dialog([checklist]), dialog([plain])])).toBe(0);
  });

  it("in a tab, lines up with a list beside it in that tab", () => {
    expect(keepsLeadingSlot(plain, "content/0/tabs/0/content/1", [tabs([avatars, plain])])).toBe(40);
  });

  it("in a tab, ignores another tab's lists and the screen's outside the tabs", () => {
    expect(keepsLeadingSlot(plain, "content/1/tabs/1/content/0", [checklist, tabs([avatars], [plain])])).toBe(0);
  });

  it("is drawn 40px wide in a list beside avatars", async () => {
    const runtime = reactive({
      data: { all: [{ id: "1", name: "Milk" }] },
      loading: new Set(),
      attention: {},
      lists: { all: { page: 1, sort: "", search: "", total: 1, capped: false } },
      dialogs: {},
      state: {},
      screen: { content: [avatars, plain], data: { all: { from: "items" } } },
      busy: { value: false },
      showsPictures: true,
      run: vi.fn(async () => ({ effects: [] })),
      filtering: () => [],
      referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
      queryTable: () => null,
      rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: { fields: [] } }),
      evaluate: (setting, scope = {}) => scope.values?.row?.[/^=row\.(\w+)$/u.exec(String(setting))?.[1]]
    });
    const { html } = await rendered(AppList, { node: plain, path: "content/1" }, undefined, { clientWidth: 1280, clientHeight: 800, provide: { [APP_SCREEN_KEY]: runtime } });
    expect([html.match(/class="app-list__slot app-list__slot--wide"/gu)?.length, rule(stylesOf("components/apps/AppList.vue"), ".app-list__slot--wide").width]).toEqual([1, "40px"]);
  });
});
