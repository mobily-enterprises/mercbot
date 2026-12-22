import { Teleport, createRenderer, h, nextTick, reactive } from "vue";
import { describe, expect, it } from "vitest";
import { STAGE_SCREEN, stageScreenTeleport } from "../../src/components/mercbot/stage.js";

// The computer's live view going full onto the stage (amazing mode, plan item 23, J7): the shell moves it there with a
// Teleport (MercbotShell.vue, its props stageScreenTeleport's), into a place the stage draws only once it has come out
// (MercbotStageHost.vue's STAGE_SCREEN, inside MercbotStage.vue). The shell is drawn before it's on the page, so nothing of
// it can be found as it's drawn. A Teleport finds its place as it's drawn, and again only when its `to` changes: one whose
// place didn't exist then had nowhere to move the live view to as Watch put it on the stage, and the page threw
// ("Cannot read properties of null (reading 'insertBefore')", 21 Dec 2026). The client tests have no DOM: here a page of
// plain nodes, drawn into by Vue's own renderer, its insertBefore a real one's, which fails on no parent as a browser's does.

class Node {
  constructor(tag, id = "") {
    Object.assign(this, { tag, id, children: [], parentNode: null, text: "" });
  }
  insertBefore(child, anchor) {
    if (child.parentNode) child.parentNode.removeChild(child);
    const at = anchor ? this.children.indexOf(anchor) : -1;
    this.children.splice(at < 0 ? this.children.length : at, 0, child);
    child.parentNode = this;
  }
  removeChild(child) {
    this.children = this.children.filter((each) => each !== child);
    child.parentNode = null;
  }
  find(test) {
    if (test(this)) return this;
    for (const child of this.children) {
      const found = child.find(test);
      if (found) return found;
    }
    return null;
  }
}

/** A page with a body, and Vue drawing into it. */
function page() {
  const body = new Node("body");
  const document = new Node("#document");
  document.insertBefore(body, null);
  const { createApp } = createRenderer({
    createElement: (tag) => new Node(tag),
    createText: (text) => Object.assign(new Node("#text"), { text }),
    createComment: (text) => Object.assign(new Node("#comment"), { text }),
    setText: (node, text) => { node.text = text; },
    setElementText: (node, text) => { node.children = []; node.text = text; },
    insert: (child, parent, anchor) => parent.insertBefore(child, anchor || null),
    remove: (child) => child.parentNode?.removeChild(child),
    parentNode: (node) => node.parentNode,
    nextSibling: (node) => {
      const siblings = node.parentNode?.children || [];
      return siblings[siblings.indexOf(node) + 1] || null;
    },
    patchProp: (node, key, _before, value) => { if (key === "id") node.id = value; },
    // Only what's on the page is found, by id or tag, as document.querySelector finds it.
    querySelector: (selector) => document.find((node) => (selector.startsWith("#") ? node.id === selector.slice(1) : node.tag === selector))
  });
  return { body, document, createApp };
}

/** The elements in a node (not the Teleport's empty text anchors). */
const drawnIn = (node) => node.children.map((child) => child.tag).filter((tag) => !tag.startsWith("#"));

describe("the live view onto the stage", () => {
  it("lands in the stage's place when it goes full, though that place wasn't drawn when the shell was", async () => {
    const { body, document, createApp } = page();
    const shell = reactive({ stageOut: false, staged: false });
    const errors = [];
    // The stage, a component of its own as MercbotStageHost.vue is, drawing its place for the live view once it's out.
    const Stage = { props: { out: Boolean }, render: (stage) => (stage.out ? h("section", [h("div", { id: STAGE_SCREEN.slice(1) })]) : null) };
    const app = createApp({
      // The shell, as it draws them: the stage, then the live view.
      render: () => h("div", [h(Stage, { out: shell.stageOut }), h(Teleport, stageScreenTeleport(shell.staged), [h("p", "The live view")])])
    });
    app.config.errorHandler = (error) => errors.push(String(error));
    app.mount(body);
    // Watch: the stage comes out with the live view on it, in one go.
    Object.assign(shell, { stageOut: true, staged: true });
    await nextTick();
    const place = document.find((node) => node.id === STAGE_SCREEN.slice(1));
    expect([errors, drawnIn(place)]).toEqual([[], ["p"]]);
    // Small again: back where the shell draws it.
    shell.staged = false;
    await nextTick();
    expect([errors, drawnIn(place)]).toEqual([[], []]);
    app.unmount();
  });
});
