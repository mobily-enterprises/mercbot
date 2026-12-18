import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// Moving through a template picker by keyboard (TemplateBrowser.vue, D-98): Down and Up, and Right and Left on a template,
// move focus through the templates in reading order, Up from the first goes back to the search, and a key held with Alt,
// Ctrl or Meta is left to the browser. There's no DOM: the search box, the list and its templates are stand-ins that note
// what was focused or scrolled, and each key is the event the browser hands the picker.
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/templates/templatesApi.js", () => ({
  templatesApi: { gallery: async () => ({ categories: [], templates: [] }) },
  testedBadge: () => "Tested Nov 30, 2026",
  testedMeaning: () => ""
}));
const { default: TemplateBrowser } = await import("../../src/components/templates/TemplateBrowser.vue");

let page = null;
beforeEach(() => {
  vi.stubGlobal("Element", class {});
  page = { activeElement: null, done: [] };
  vi.stubGlobal("document", page);
});

/** A focusable stand-in: inside the search field or a template entry (`within`), noting each focus and scroll. */
function focusable(name, within) {
  const element = Object.assign(new Element(), {
    name,
    closest: (selector) => (selector === within ? element : null),
    focus: (options) => { page.activeElement = element; page.done.push(["focus", name, options]); },
    scrollIntoView: (options) => page.done.push(["scroll", name, options])
  });
  return element;
}

/** A picker (`picking`) whose list holds three templates, its search box focused. */
async function picker({ picking = true } = {}) {
  const mounted = bareMount(TemplateBrowser, { picking });
  await nextTurn();
  const search = focusable("search", "[data-template-search]");
  const entries = ["Pantry", "Ledger", "Sprout"].map((name) => focusable(name, "[data-template-entry]"));
  mounted.setup.search = search;
  mounted.setup.list = { querySelectorAll: (selector) => (selector === "[data-template-entry]" ? entries : []) };
  page.activeElement = search;
  /** Presses `key` where focus is, with `modifiers`; whether the picker kept it from the browser. */
  const press = (key, modifiers = {}) => {
    const event = { key, target: page.activeElement, altKey: false, ctrlKey: false, metaKey: false, prevented: false, preventDefault() { this.prevented = true; }, ...modifiers };
    mounted.setup.onKeydown(event);
    return event.prevented;
  };
  return { press, search, entries, focused: () => page.activeElement.name, done: page.done };
}

describe("moving through a picker's templates by keyboard", () => {
  it("goes from the search to the first template with Down, scrolling it into view", async () => {
    const list = await picker();
    const kept = list.press("ArrowDown");
    expect([kept, list.done]).toEqual([true, [["focus", "Pantry", { preventScroll: true }], ["scroll", "Pantry", { block: "nearest" }]]]);
  });

  it("goes to the next template with Down and with Right", async () => {
    const list = await picker();
    list.press("ArrowDown");
    list.press("ArrowDown");
    const second = list.focused();
    list.press("ArrowRight");
    expect([second, list.focused()]).toEqual(["Ledger", "Sprout"]);
  });

  it("goes to the template before with Up and with Left", async () => {
    const list = await picker();
    for (let step = 0; step < 3; step += 1) list.press("ArrowDown");
    list.press("ArrowUp");
    const back = list.focused();
    list.press("ArrowLeft");
    expect([back, list.focused()]).toEqual(["Ledger", "Pantry"]);
  });

  it("stays on the last template with Down", async () => {
    const list = await picker();
    for (let step = 0; step < 5; step += 1) list.press("ArrowDown");
    expect(list.focused()).toBe("Sprout");
  });

  it("goes back to the search with Up from the first template, scrolling nothing", async () => {
    const list = await picker();
    list.press("ArrowDown");
    page.done.length = 0;
    const kept = list.press("ArrowUp");
    expect([kept, list.focused(), list.done]).toEqual([true, "search", [["focus", "search", { preventScroll: true }]]]);
  });

  it("leaves Right and Left in the search box to move its caret", async () => {
    const list = await picker();
    const kept = [list.press("ArrowRight"), list.press("ArrowLeft")];
    expect([kept, list.done]).toEqual([[false, false], []]);
  });

  for (const modifier of ["altKey", "ctrlKey", "metaKey"]) {
    it(`leaves a key held with ${modifier.replace("Key", "")} to the browser`, async () => {
      const list = await picker();
      const kept = list.press("ArrowDown", { [modifier]: true });
      expect([kept, list.done]).toEqual([false, []]);
    });
  }

  it("leaves the arrows to the browser on the gallery's page, where it isn't a picker", async () => {
    const list = await picker({ picking: false });
    const kept = list.press("ArrowDown");
    expect([kept, list.done]).toEqual([false, []]);
  });
});
