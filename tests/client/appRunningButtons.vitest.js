import { readFileSync } from "node:fs";
import { parse } from "@vue/compiler-sfc";
import { describe, expect, it } from "vitest";

// A button whose request is on its way keeps its place and its words (docs/ui-style.md, section 6, presses; JSKIT's
// v-pending): it is pending, marked unavailable (`aria-disabled`) and ignoring a second press, so one press sends one
// request, never disabled, which fades it and drops the keyboard's focus to the page, and its label doesn't change
// under the person's eyes. The buttons are read from each component's template, as Vue compiles it.
const ELEMENT = 1;
const ATTRIBUTE = 6;
const DIRECTIVE = 7;

/** Every element of a component's template, each with its attributes, bindings and directives by name. */
function elementsOf(file) {
  const source = readFileSync(new URL(`../../src/components/apps/${file}`, import.meta.url), "utf8");
  const found = [];
  const walk = (node) => {
    if (node.type === ELEMENT) {
      const props = {};
      for (const prop of node.props) {
        if (prop.type === ATTRIBUTE) props[prop.name] = prop.value?.content ?? "";
        else if (prop.type === DIRECTIVE) props[prop.name === "bind" ? `:${prop.arg?.content}` : prop.name === "on" ? `@${prop.arg?.content}` : `v-${prop.name}`] = prop.exp?.content ?? "";
      }
      found.push({ tag: node.tag, props, words: node.children.map((child) => (child.type === 2 ? child.content : child.type === 5 ? `{{ ${child.content.content} }}` : "")).join("").trim() });
    }
    for (const child of node.children || []) walk(child);
  };
  walk(parse(source).descriptor.template.ast);
  return found;
}

/** The one button of `file` that `pick` finds. */
function buttonOf(file, pick) {
  // A button is Vuetify's, or in Mercbot's own look the shared pill (docs/ui-style.md, section 6), v-pending on its button.
  const buttons = elementsOf(file).filter((element) => ["v-btn", "MercbotPill"].includes(element.tag) && pick(element));
  expect(buttons, `one such button in ${file}`).toHaveLength(1);
  return buttons[0];
}

describe("a button while its request runs", () => {
  it("is Reset practice data and Publish on a draft, each pending while it runs, its label unchanged", () => {
    const reset = buttonOf("AppFrame.vue", (button) => button.props["@click"] === "resetPractice");
    const publish = buttonOf("AppFrame.vue", (button) => button.props["@click"] === "publish");
    expect([reset.props["v-pending"], reset.words]).toEqual(["resetting", "Reset practice data"]);
    expect([publish.props["v-pending"], publish.words]).toEqual(["publishing", "Publish"]);
    // Neither runs while the other does: the other one is the one that can't run then.
    expect([reset.props[":disabled"], publish.props[":disabled"]]).toEqual(["publishing", "resetting"]);
  });

  it("is the Data tab's Import, pending while it imports, its label unchanged", () => {
    const run = buttonOf("AppsTable.vue", (button) => button.props["@click"] === "runImport");
    expect(run.props["v-pending"]).toBe("importing.busy");
    expect(run.props[":disabled"]).not.toContain("importing.busy");
    expect(run.words).not.toContain("Importing");
  });

  it("is the Data tab's Export, pending while it exports, its label unchanged", () => {
    const exporter = buttonOf("AppsTable.vue", (button) => button.props["prepend-icon"] === "$download");
    expect([exporter.props["v-pending"], exporter.props[":disabled"], exporter.words]).toEqual(["exporting", "!table", "Export"]);
  });

  it("is Restore in the restore dialog, pending while it restores, its label unchanged", () => {
    const restore = buttonOf("AppDetailsPanel.vue", (button) => button.props["@click"] === "restore");
    expect([restore.props["v-pending"], restore.props[":disabled"], restore.words]).toEqual(["restoring", undefined, "Restore"]);
  });

  it("is the icon picker's Save, pending while it saves, its label unchanged", () => {
    const save = buttonOf("AppIconPicker.vue", (button) => button.props["@click"]?.startsWith("emit('save'"));
    expect([save.props["v-pending"], save.props[":disabled"], save.words]).toEqual(["saving", undefined, "Save"]);
  });

  it("is the record dialog's Save, pending while it saves or its file goes up, its label unchanged", () => {
    const save = buttonOf("RecordDialog.vue", (button) => button.props["@click"] === "save");
    expect([save.props["v-pending"], save.props[":disabled"], save.words]).toEqual(["saving", "!valid", "Save"]);
  });

  it("is an app's Save look, pending while it saves, its label unchanged", () => {
    const save = buttonOf("AppDetailsPanel.vue", (button) => button.props["@click"] === "saveLook");
    expect([save.props["v-pending"], save.props[":disabled"], save.words]).toEqual(["savingLook", undefined, "Save look"]);
  });

  it("is a field's Remove everywhere, pending while it removes, its label unchanged", () => {
    const remove = buttonOf("FieldRemoval.vue", (button) => button.props["@click"] === "remove");
    expect([remove.props["v-pending"], remove.props[":disabled"], remove.words]).toEqual(["removing", undefined, "Remove everywhere"]);
  });
});
