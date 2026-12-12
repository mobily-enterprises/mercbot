import { defineComponent, h } from "vue";
import { vi } from "vitest";
import { attributes, textOf } from "./ssrRendered.js";

// A menu (MercbotMenu.vue, docs/ui-style.md "Menus") checked as a screen reader and the keyboard meet it. The client
// tests have no DOM: a menu is drawn in place, open, as a page shows it once opened, beside its opener, which Vuetify's
// own v-menu draws, so the opener carries what Vuetify gives it (aria-haspopup, aria-expanded). A test file mocks
// Vuetify's menu with it:
//   vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));

/** Vuetify's VMenu module, its menu drawing its content in place beside the opener Vuetify's own menu draws. */
export function drawnOpen({ VMenu }) {
  return {
    VMenu: defineComponent({
      name: "VMenu",
      inheritAttrs: false,
      setup: (_props, { attrs, slots }) => () => [h(VMenu, attrs, slots.activator ? { activator: slots.activator } : {}), slots.default?.()]
    })
  };
}

const OPENING = /<([\w-]+)(?:\s(?:[^>"']|"[^"]*"|'[^']*')*)?>/gu;

/** Each element of `html` whose opening tag matches `pattern`: its attributes and the HTML inside it. */
function elementsWith(html, pattern) {
  return [...html.matchAll(OPENING)].filter(([tag]) => pattern.test(tag)).map((opening) => {
    const start = opening.index + opening[0].length;
    const tags = new RegExp(`<(/?)${opening[1]}(?:\\s(?:[^>"']|"[^"]*"|'[^']*')*)?>`, "gu");
    tags.lastIndex = start;
    let depth = 1;
    let tag = null;
    while (depth && (tag = tags.exec(html))) {
      if (tag[1]) depth -= 1;
      else if (!tag[0].endsWith("/>")) depth += 1;
    }
    return { attrs: attributes(opening[0]), inside: html.slice(start, tag ? tag.index : html.length) };
  });
}

/**
 * Each menu in `html`, as a screen reader meets it: its name (its opener's, by aria-labelledby, or its own aria-label),
 * its opener's aria-haspopup and aria-expanded, and each item: [its role, its words, aria-checked, aria-disabled] (the
 * last two only where given).
 */
export function menusIn(html) {
  return elementsWith(html, /\srole="menu"/u).map(({ attrs, inside }) => {
    const id = attrs["aria-labelledby"];
    const opener = id ? elementsWith(html, new RegExp(`\\sid="${id}"`, "u"))[0] : null;
    const items = elementsWith(inside, /\srole="menuitem(?:radio|checkbox)?"/u).map((item) => [
      item.attrs.role,
      textOf(item.inside),
      ...(item.attrs["aria-checked"] === undefined ? [] : [item.attrs["aria-checked"]]),
      ...(item.attrs["aria-disabled"] === undefined ? [] : [`aria-disabled=${item.attrs["aria-disabled"]}`])
    ]);
    return {
      name: opener ? opener.attrs["aria-label"] ?? textOf(opener.inside) : attrs["aria-label"],
      opener: opener ? [opener.attrs["aria-haspopup"], opener.attrs["aria-expanded"]] : null,
      items
    };
  });
}

/**
 * What the keys do in the `index`th menu drawn (renderedWithPresses' `drawn`: MercbotMenu's own keydown listener, the
 * `menu` its slot binds), over stand-ins for its `count` items in a stand-in page: for each key, from each item, where
 * the focus goes (an item's index, or "opener": its opener, or for a menu at a target what had the focus as it
 * opened), or "left" where the key is left to the browser and Vuetify: Vuetify's row turns Enter and Space into its
 * click, and Vuetify's menu closes at Escape, back on its opener. Tab is taken from Vuetify but not from the browser,
 * which moves on from where the menu left the focus: "opener, moving on".
 */
export function keysIn(drawn, count, index = 0) {
  const setup = drawn.filter((each) => each.name === "MercbotMenu")[index]?.setup;
  if (!setup) throw new Error(`No menu ${index} was drawn`);
  const { menu } = setup;
  const page = { activeElement: null, getElementById: (id) => (id === menu["aria-labelledby"] ? opener : null) };
  const standIn = (label) => ({ label, focus() { page.activeElement = this; }, contains(other) { return other === this; } });
  const opener = standIn("opener");
  // A menu opened at a target has no opener of its own: what had the focus as it opened (the button pressed) is.
  if (!menu["aria-labelledby"]) setup.focusedBefore = opener;
  const items = Array.from({ length: count }, (_, at) => standIn(at));
  const element = { querySelectorAll: () => items };
  vi.stubGlobal("document", page);
  const press = (key, from) => {
    items[from].focus();
    const event = { key, target: items[from], currentTarget: element, prevented: false, stopped: false };
    event.preventDefault = () => { event.prevented = true; };
    event.stopImmediatePropagation = () => { event.stopped = true; };
    menu.onKeydownCapture(event);
    if (!event.stopped) return "left";
    return event.prevented ? page.activeElement.label : `${page.activeElement.label}, moving on`;
  };
  const each = (key) => items.map((_, from) => press(key, from));
  return {
    ArrowDown: each("ArrowDown"),
    ArrowUp: each("ArrowUp"),
    Home: each("Home"),
    End: each("End"),
    Tab: press("Tab", 0),
    Enter: press("Enter", 0),
    Space: press(" ", 0),
    Escape: press("Escape", 0)
  };
}

/** What keysIn finds in a menu of `count` items that keeps the pattern. */
export function menuKeys(count) {
  const each = (to) => Array.from({ length: count }, (_, from) => to(from));
  return {
    ArrowDown: each((from) => (from + 1) % count),
    ArrowUp: each((from) => (from - 1 + count) % count),
    Home: each(() => 0),
    End: each(() => count - 1),
    Tab: "opener, moving on",
    Enter: "left",
    Space: "left",
    Escape: "left"
  };
}
