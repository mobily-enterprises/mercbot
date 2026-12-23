import { readFileSync } from "node:fs";
import { parse } from "@vue/compiler-sfc";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// A button whose request runs is pending while it runs (v-pending: aria-disabled, its clicks ignored), never `disabled`,
// which drops the keyboard's focus to the page: so a person on the keyboard stays where they were, and it is still sent
// once. Its other conditions (nothing to send yet) may still disable it. A rule of the components' templates, checked on
// Vue's own parse of each (as a lint rule would): the button is found by its attribute and words, whatever the layout,
// its v-pending is exactly its running flag (or Boolean() of it), and its :disabled never reads that flag. Then the handlers a form's Enter
// reaches without the button, which turn a second press away themselves.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
const BUTTONS = new Set(["button", "v-btn", "MercbotPill"]);
/** Every button element in `file`'s template, as Vue parses it. */
function buttonsOf(file) {
  const source = readFileSync(new URL(`../../src/components/mercbot/${file}`, import.meta.url), "utf8");
  const found = [];
  const walk = (node) => {
    if (node.type === 1 && BUTTONS.has(node.tag)) found.push(node);
    for (const child of node.children || []) walk(child);
    for (const branch of node.branches || []) walk(branch);
  };
  walk(parse(source).descriptor.template.ast);
  return found;
}
/** A node's words, its spaces as one. */
const wordsOf = (node) => (node.type === 2 ? node.content : (node.children || []).map(wordsOf).join(" ")).replace(/\s+/gu, " ").trim();
/**
 * The buttons `marker` names: one of its attributes as written (`@click="act"`, `type="submit"`; one ending in `(` names
 * a call's start), then, after `>`, the start of its words.
 */
function tags(file, marker) {
  const [attribute, words = ""] = marker.split(">");
  const written = (prop) => (attribute.endsWith("(") ? prop.loc.source.startsWith(attribute) : prop.loc.source === attribute);
  return buttonsOf(file).filter((node) => node.props.some(written) && wordsOf(node).startsWith(words));
}
/** The expression a directive (`pending`, or `bind` with `arg`) is given, or null. */
const directive = (node, name, arg) => node.props.find((prop) => prop.type === 7 && prop.name === name && (!arg || prop.arg?.content === arg))?.exp?.content ?? null;
/** The flag a v-pending reads: `adding` in `Boolean(adding)`, else its whole expression. */
const flagOf = (pending) => /^Boolean\((.+)\)$/u.exec(pending)?.[1] ?? pending;
const mentions = (expression, flag) => expression !== null && new RegExp(`(^|[^\\w.])${flag.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}($|[^\\w])`, "u").test(expression);

const RUNNING = [
  ["MercbotAddAccount.vue", 'type="submit"', "busy"],
  ["MercbotAskCard.vue", '@click="act"', "busy"],
  ["MercbotChangeTemplateDialog.vue", '@click="change"', "busy", 2],
  ["MercbotAppPeople.vue", "@click=\"forget('me')\">That's not me", "busy"],
  ["MercbotAppPeople.vue", 'type="submit"', "busy"],
  ["MercbotAppPeople.vue", '@click="pick(user)"', "busy"],
  ["MercbotAppPeople.vue", '@click="confirm(person)"', "busy"],
  ["MercbotAppPeople.vue", '@click="forget(person.id)">Refuse', "busy"],
  ["MercbotAppPeople.vue", '@click="forget(person.id)">Undo', "busy"],
  ["MercbotDescribeBox.vue", 'type="submit"', "busy"],
  ["MercbotDiscussionCard.vue", "@click=\"press(", "busy", 6],
  ["MercbotFileViewer.vue", '@click="edit"', "opening"],
  ["MercbotGithubRepoPick.vue", '@click="look({ more: true })"', "loading"],
  ["MercbotHomeName.vue", 'type="submit"', "saving"],
  ["MercbotKnowledgeSection.vue", '@click="fileInput?.click()"', "adding"],
  ["MercbotKnowledgeSection.vue", '@click="saveEditor"', "editor.saving"],
  ["MercbotLiveView.vue", '@click="startRecording"', "teachState === 'starting'"],
  ["MercbotNewChat.vue", 'type="submit"', "starting"],
  ["MercbotPlanReview.vue", 'type="submit"', "asking"],
  ["MercbotPlanReview.vue", '@click="add"', "busy"],
  ["MercbotSettingsLink.vue", '@click="unlink"', "busy"],
  ["MercbotSettingsLink.vue", '@click="link"', "busy"],
  ["MercbotSettingsPermissions.vue", '@click="remove(rule)"', "saving"],
  ["MercbotSettingsPermissions.vue", 'type="submit"', "saving"],
  ["MercbotSettingsVault.vue", '@click="more"', "loadingMore"],
  ["MercbotVaultItemDialog.vue", 'type="submit"', "saving"],
  ["MercbotVaultImport.vue", '@click="run"', "busy"]
];

describe("a running button in Mercbot's own screens", () => {
  // Each entry's buttons: one, unless it says how many share the marker.
  for (const [file, marker, flag, count = 1] of RUNNING) {
    it(`is pending while it runs, never disabled for it: ${file} ${marker}`, () => {
      const found = tags(file, marker);
      expect(found.length).toBe(count);
      for (const node of found) {
        expect([flagOf(directive(node, "pending") ?? ""), mentions(directive(node, "bind", "disabled"), flag)], node.loc.source).toEqual([flag, false]);
      }
    });
  }
});

const plugins = vi.hoisted(() => ({ calls: [], answer: () => new Promise(() => {}) }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: new Proxy({}, { get: (_, name) => (...args) => { plugins.calls.push([name, ...args]); return plugins.answer(name); } })
}));
const discussions = vi.hoisted(() => ({ presses: [] }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: { discussion: (...args) => new Promise((resolve) => discussions.presses.push({ args, resolve })) }
}));

describe("a press while the same one runs", () => {
  it("adds an account once, however often its form is sent while it's adding", async () => {
    const { default: MercbotAddAccount } = await import("../../src/components/mercbot/MercbotAddAccount.vue");
    const added = [];
    const form = bareMount(MercbotAddAccount, { plugin: { id: "gmail", name: "Gmail", auth: "oauth" }, busy: true, onAdd: (entry) => added.push(entry) });
    form.setup.submit();
    expect(added).toEqual([]);
    form.unmount();
  });

  it("searches an app's people once while a search runs", async () => {
    const { default: MercbotAppPeople } = await import("../../src/components/mercbot/MercbotAppPeople.vue");
    plugins.calls = [];
    plugins.answer = (name) => (name === "appPerson" ? Promise.resolve({ via: "none" }) : new Promise(() => {}));
    const people = bareMount(MercbotAppPeople, { plugin: { id: "p", name: "Teamwork" }, account: { id: "a1", label: "" }, managesHome: false });
    await nextTurn();
    people.setup.words = "Ada";
    people.setup.search();
    people.setup.search();
    people.setup.pick({ id: "u1" });
    expect(plugins.calls.filter(([name]) => name !== "appPerson").map(([name]) => name)).toEqual(["appUsers"]);
    people.unmount();
  });

  it("presses a discussion's card once while its press runs", async () => {
    const { default: MercbotDiscussionCard } = await import("../../src/components/mercbot/MercbotDiscussionCard.vue");
    discussions.presses = [];
    const message = { id: "88", kind: "discussion", body: { question: "Tiles or wood?", status: "proposed", for: { id: "2", name: "Kim" }, bots: [], rounds: 2, round: 0, spentNano: 0, passed: [] } };
    const shown = bareMount(MercbotDiscussionCard, { message, chat: { id: "40", madeBy: "2", bots: [] }, me: "2", manages: false });
    shown.setup.press("start", { rounds: 2 });
    shown.setup.press("cancel");
    expect(discussions.presses.map((press) => press.args[2])).toEqual(["start"]);
    shown.unmount();
  });
});
