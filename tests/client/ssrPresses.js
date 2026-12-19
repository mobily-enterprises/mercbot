import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { theme } from "../../src/theme/index.js";
import { textOf } from "./ssrRendered.js";

// A component rendered as tests/client/ssrRendered.js renders one, keeping each component drawn on the way (`drawn`): its
// name, props, attributes, its own refs and functions (`setup`), what its parent gave it (`given`: its listeners too,
// onClick, onConfirm, "onUpdate:modelValue") and the words its default slot holds. The client tests have no DOM, so a press is the listener
// its parent gave the drawn control, called as the browser would call it: `pressOf(drawn, "VBtn", "Next page")()`. A
// page that draws none of Vuetify's components is drawn without it (`vuetify: false`), as a page of the app's own parts;
// one a layout holds on the page is drawn `within` it (Vuetify's VLayout). `vuetify` is the Vuetify it was drawn with,
// whose themes a page may add to.

/** The words a slot's vnodes hold, their spaces as one. */
const slotWords = (nodes) => (Array.isArray(nodes) ? nodes.map((node) => (typeof node?.children === "string" ? node.children : slotWords(node?.children))).join(" ") : "").replace(/\s+/gu, " ").trim();

/**
 * @param {object} component
 * @param {Record<string, unknown>} [props]
 * @param {{ provide?: Record<string, unknown>, drive?: (setup: Record<string, any>) => unknown, clientWidth?: number, components?: Record<string, object>, vuetify?: boolean, within?: object }} [page]
 */
export async function renderedWithPresses(component, props = {}, { provide = {}, drive = () => {}, clientWidth, components = {}, vuetify = true, within } = {}) {
  const drawn = [];
  let setup = null;
  const app = createSSRApp({ render: () => (within ? h(within, () => h(component, props)) : h(component, props)) });
  for (const key of Reflect.ownKeys(provide)) app.provide(key, provide[key]);
  for (const [name, registered] of Object.entries(components)) app.component(name, registered);
  const installed = vuetify ? createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: clientWidth === undefined ? true : { clientWidth } }) : null;
  if (installed) app.use(installed);
  // A slot read for its words, outside the render, is read here on purpose: Vue's warning about it says nothing.
  app.config.warnHandler = (message, _instance, trace) => {
    if (!message.startsWith("Slot \"default\" invoked outside of the render function")) console.warn(`[Vue warn]: ${message}${trace}`);
  };
  app.mixin({
    created() {
      const words = (() => {
        try {
          return slotWords(this.$slots.default?.());
        } catch {
          return "";
        }
      })();
      drawn.push({ name: this.$options.name ?? this.$options.__name, props: this.$props, attrs: this.$attrs, given: this.$.vnode.props || {}, words, setup: this.$.setupState });
    },
    async serverPrefetch() {
      if (this.$.type !== component) return;
      setup = this.$.setupState;
      await drive(setup);
    }
  });
  const html = (await renderToString(app)).replaceAll("&#39;", "'").replaceAll("&quot;", "\"").replace(/ data-v-[0-9a-f]+(="")?/gu, "");
  return { html, text: textOf(html), setup, drawn, vuetify: installed };
}

/**
 * The press (its parent's listener) of the drawn component named `name` whose aria-label, label, title or words are
 * `label` (the first drawn, when undefined): a click for a button, `event` for another listener ("onConfirm",
 * "onUpdate:modelValue"). Throws when there is none.
 */
export function pressOf(drawn, name, label, event = "onClick") {
  const found = drawn.find((each) => each.name === name && (each.attrs["aria-label"] === label || each.props?.ariaLabel === label || each.props?.label === label || each.props?.title === label || each.words === label || label === undefined));
  const listener = found?.given[event];
  if (!listener) throw new Error(`No ${name} "${label}" with ${event} was drawn`);
  return (...args) => (Array.isArray(listener) ? listener.map((each) => each(...args)) : listener(...args));
}

/** A key pressed in a field, as the browser sends it to a keydown listener: `keyEvent("Enter")`. */
export const keyEvent = (key) => ({ key, preventDefault: () => {}, stopPropagation: () => {} });
