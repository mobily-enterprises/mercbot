import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Every popup of actions or choices on Mercbot's screens is a menu to a screen reader and from the keyboard
// (docs/ui-style.md, "Menus"): it is a MercbotMenu, whose list binds its default slot's `menu` (role menu, named by its
// opener, the keys) and whose rows are each a menuitem, or a menuitemradio or menuitemcheckbox saying whether it's
// checked. A plain v-menu holding list rows is a list to a screen reader, and its keys stop at one v-list (twelve menus
// were, until 12 Dec 2026). Read from every .vue file's template as written, so a screen added later is held to it too.
const APP = fileURLToPath(new URL("../..", import.meta.url));
const vueFiles = (dir) => readdirSync(path.join(APP, dir), { recursive: true })
  .filter((name) => name.endsWith(".vue") && !name.split(path.sep).includes("node_modules"))
  .map((name) => path.join(dir, name));
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const TAG = /<(\/?)([A-Za-z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/gu;
const MENUS = new Set(["v-menu", "VMenu", "MercbotMenu"]);
const ROW = /^(?:v-list-item|VListItem)$/u;

/** The template of the SFC `source` as a tree of { tag, attrs, line, children }, its comments and {{ }} blanked out. */
function templateTree(source) {
  const start = source.search(/^<template>/mu);
  const end = source.lastIndexOf("</template>");
  const root = { tag: "template", attrs: "", line: 0, children: [] };
  if (start < 0) return root;
  const blank = (text) => text.replace(/[^\n]/gu, " ");
  const template = source.slice(0, end).replace(/<!--[\s\S]*?-->|\{\{[\s\S]*?\}\}/gu, blank);
  const stack = [root];
  TAG.lastIndex = start + "<template>".length;
  for (let tag = TAG.exec(template); tag; tag = TAG.exec(template)) {
    const [, closing, name, attrs, selfClosing] = tag;
    if (closing) {
      const at = stack.findLastIndex((node) => node.tag === name);
      if (at > 0) stack.length = at;
      continue;
    }
    const node = { tag: name, attrs, line: template.slice(0, tag.index).split("\n").length, children: [] };
    stack.at(-1).children.push(node);
    if (!selfClosing && !VOID.has(name)) stack.push(node);
  }
  return root;
}

/** Every node under `node`, not going into another menu or into an opener (`#activator`). */
function* within(node) {
  for (const child of node.children) {
    if (child.tag === "template" && /#activator\b|v-slot:activator\b/u.test(child.attrs)) continue;
    yield child;
    if (!MENUS.has(child.tag)) yield* within(child);
  }
}

function* everyNode(node) {
  for (const child of node.children) {
    yield child;
    yield* everyNode(child);
  }
}

/** Each `file:line` problem of the menus in `file`, with its fix. */
function menuProblems(file) {
  const tree = templateTree(readFileSync(path.join(APP, file), "utf8"));
  const problems = [];
  for (const menu of everyNode(tree)) {
    if (!MENUS.has(menu.tag)) continue;
    const rows = [...within(menu)].filter((node) => ROW.test(node.tag));
    if (menu.tag !== "MercbotMenu") {
      if (rows.length && !file.endsWith("MercbotMenu.vue")) problems.push(`${file}:${menu.line} a plain v-menu of list rows: make it a MercbotMenu, its list binding the slot's menu`);
      continue;
    }
    // The default slot's `menu`, by the name the slot gives it (`#default="{ menu }"`, or `{ menu: beside }` in a menu's),
    // beside the slot's other props (`{ menu, opener }`).
    const slot = menu.children.find((node) => node.tag === "template" && /(?:#default|v-slot(?::default)?)=/u.test(node.attrs));
    const bound = /\{(?:[^}]*,)?\s*menu\s*(?::\s*(\w+)\s*)?(?:,[^}]*)?\}/u.exec(slot?.attrs ?? "");
    const name = bound ? bound[1] ?? "menu" : null;
    if (!name || ![...within(menu)].some((node) => new RegExp(`\\sv-bind="${name}"`, "u").test(node.attrs))) problems.push(`${file}:${menu.line} a MercbotMenu whose list doesn't bind the slot's menu: #default="{ menu }" and v-bind="menu" on its v-list`);
    for (const row of rows) {
      const role = /\srole="(menuitem|menuitemradio|menuitemcheckbox)"/u.exec(row.attrs)?.[1] ?? (/\s:role="/u.test(row.attrs) ? "bound" : null);
      if (!role) problems.push(`${file}:${row.line} a menu's row without a menu role: give it role="menuitem", or menuitemradio / menuitemcheckbox with aria-checked`);
      else if (role !== "menuitem" && !/\s:?aria-checked="/u.test(row.attrs)) problems.push(`${file}:${row.line} a ${role} without aria-checked: say whether it's checked`);
    }
  }
  return problems;
}

describe("every popup of list rows on Mercbot's screens", () => {
  it("is a MercbotMenu, its list the menu and each row a menu item", () => {
    expect([...vueFiles("src"), ...vueFiles("packages")].flatMap(menuProblems)).toEqual([]);
  });
});
