import { readFileSync } from "node:fs";
import * as Vue from "vue";
import { compile } from "@vue/compiler-dom";
import { compileScript, parse } from "@vue/compiler-sfc";

// A component mounted with its template compiled for the browser, as the page runs it, so a key pressed in it reaches
// its listeners through their key and modifiers (Vue's withKeys and withModifiers): a press of Enter runs only what
// @keydown.enter names. The client tests import components compiled for the server, which keeps a field's listeners but
// not their keys, so a press there runs every keydown listener whatever the key (ssrPresses.js). The client tests have
// no DOM: each element is a plain object with the props it was given, in a tree the renderer keeps. A component the app
// doesn't register (Vuetify's, here) is an element of its own tag holding its props and listeners, as the template gave
// them, and so is one the template imports (its name capitalised), which is never mounted: only this component's own
// template runs.

/** A renderer into plain objects (`{ tag, props, children, parent }`), keeping the tree so the page's elements are found. */
function objectRenderer() {
  const remove = (child) => {
    const siblings = child.parent?.children;
    if (siblings) siblings.splice(siblings.indexOf(child), 1);
    child.parent = null;
  };
  const node = (fields) => ({ parent: null, children: [], props: {}, ...fields });
  return Vue.createRenderer({
    createElement: (tag) => node({ tag }),
    createText: (text) => node({ text }),
    createComment: (text) => node({ comment: text }),
    setText: (made, text) => {
      made.text = text;
    },
    setElementText: (element, text) => {
      for (const child of [...element.children]) remove(child);
      element.text = text;
    },
    insert: (child, parent, anchor = null) => {
      if (child.parent) remove(child);
      child.parent = parent;
      const at = anchor ? parent.children.indexOf(anchor) : -1;
      parent.children.splice(at < 0 ? parent.children.length : at, 0, child);
    },
    remove,
    parentNode: (made) => made.parent,
    nextSibling: (made) => (made.parent ? made.parent.children[made.parent.children.indexOf(made) + 1] ?? null : null),
    patchProp: (element, key, _before, after) => {
      element.props[key] = after;
    }
  });
}

/** The template of the SFC at `file`, compiled for the browser against its script's bindings: its render function. */
function browserRender(file) {
  const { descriptor } = parse(readFileSync(file, "utf8"), { filename: String(file) });
  // Its imported components (named in PascalCase) left out of the bindings, so each is drawn as an element of its name;
  // a capitalised value the template reads is still read from the component's own setup, and a constant (in capitals,
  // SEPARATORS) is one of its bindings.
  const { bindings } = compileScript(descriptor, { id: "key-presses" });
  const own = Object.fromEntries(Object.entries(bindings).filter(([name]) => !/^[A-Z][a-z]/u.test(name)));
  const { code } = compile(descriptor.template.content, { mode: "function", prefixIdentifiers: true, bindingMetadata: own });
  return new Function("Vue", code)(Vue);
}

/**
 * `component` (as the test imported it) mounted with the template of its SFC at `file` compiled for the browser, with
 * `props`, and the app registering `components` (name: component), each drawn as itself in place of an element. `press(label, key)` presses a key in the element whose aria-label is `label`, as the browser sends it
 * (`{ key }`, "Enter", "Escape", "a"), and answers whether its default was prevented; `leave(label)` leaves it (blur);
 * `click(label)` clicks it; `rightClick(className, event)` right-clicks the first element of that class (one with no
 * label of its own); `fireOn(className, name, event)` calls its listeners of `name` ("onError"), as the browser does;
 * `shown(label)` is whether it is on the page; `setup` the component's own refs and functions.
 * @param {object} component
 * @param {URL} file the component's .vue file
 * @param {Record<string, unknown>} [props]
 * @param {Record<string, object>} [components]
 */
export function mountedForKeys(component, file, props = {}, components = {}) {
  const app = objectRenderer().createApp({ ...component, ssrRender: undefined, render: browserRender(file) }, props);
  for (const [name, registered] of Object.entries(components)) app.component(name, registered);
  app.config.warnHandler = () => {};
  // Its server-compiled setup notes itself in the render's context, as bareMount.js says.
  app.provide(Vue.ssrContextKey, {});
  const root = { tag: "root", parent: null, children: [], props: {} };
  app.mount(root);
  const found = (label, under = root) => {
    for (const child of under.children) {
      if (child.props?.["aria-label"] === label) return child;
      const deeper = found(label, child);
      if (deeper) return deeper;
    }
    return null;
  };
  const ofClass = (name, under = root) => {
    for (const child of under.children) {
      if (String(child.props?.class || "").split(" ").includes(name)) return child;
      const deeper = ofClass(name, child);
      if (deeper) return deeper;
    }
    return null;
  };
  const element = (label) => found(label) ?? (() => {
    throw new Error(`Nothing labelled "${label}" is on the page`);
  })();
  /** Each listener of `name` on the element labelled `label`, called with `event`, as the browser calls them. */
  const fire = (label, name, event) => {
    const listeners = element(label).props[name];
    for (const listener of [listeners].flat()) listener?.(event);
  };
  return {
    setup: app._instance.setupState,
    shown: (label) => found(label) !== null,
    press(label, key) {
      const event = { key, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} };
      fire(label, "onKeydown", event);
      return event.defaultPrevented;
    },
    leave: (label) => fire(label, "onBlur", {}),
    click: (label) => fire(label, "onClick", {}),
    rightClick(className, event) {
      this.fireOn(className, "onContextmenu", event);
    },
    fireOn(className, name, event) {
      const target = ofClass(className);
      if (!target) throw new Error(`Nothing of class "${className}" is on the page`);
      for (const listener of [target.props[name]].flat()) listener?.(event);
    },
    unmount: () => app.unmount()
  };
}
