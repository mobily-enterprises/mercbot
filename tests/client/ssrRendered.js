import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { theme } from "../../src/theme/index.js";

// A component rendered with the app's Vuetify, as the person would see it, after `drive` has done with its own state
// (setup's refs and functions) what the person or its reads would: a read started, a press, a reply. The client tests
// compile components for the server, so a component's onMounted never runs here; `drive` starts what it would start.
// The window is Vuetify's server default (0 wide, so a phone's) unless `clientWidth` (and `clientHeight`) size it, and
// the page provides the component what `provide` holds (key: value).

/**
 * @param {object} component
 * @param {Record<string, unknown>} [props]
 * @param {(setup: Record<string, any>) => unknown} [drive]
 * @param {{ clientWidth?: number, clientHeight?: number, provide?: Record<string, unknown> }} [page]
 */
export async function rendered(component, props = {}, drive = () => {}, { clientWidth, clientHeight, provide = {} } = {}) {
  let setup = null;
  const app = createSSRApp({ render: () => h(component, props) });
  for (const [key, value] of Object.entries(provide)) app.provide(key, value);
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: clientWidth === undefined ? true : { clientWidth, clientHeight } }));
  app.mixin({
    async serverPrefetch() {
      if (this.$.type !== component) return;
      setup = this.$.setupState;
      await drive(setup);
    }
  });
  const html = (await renderToString(app)).replaceAll("&#39;", "'").replaceAll("&quot;", "\"").replace(/ data-v-[0-9a-f]+(="")?/gu, "");
  return { html, text: textOf(html), setup };
}

/** HTML's words, their spaces as one. */
export const textOf = (html) => String(html || "").replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim();

/** An element's attributes, as { name: value } ("" for a bare one). */
export const attributes = (tag) => Object.fromEntries([...String(tag).matchAll(/\s([\w:@.-]+)(?:="([^"]*)")?/gu)].map(([, name, value]) => [name, value ?? ""]));

/** The attributes of the button whose words are `words`, or null. */
export function buttonNamed(html, words) {
  for (const [, opening, inside] of html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/gu)) {
    if (textOf(inside) === words) return attributes(opening);
  }
  return null;
}

/** The attributes of every element whose opening tag matches `pattern`. */
export const elements = (html, pattern) => [...html.matchAll(/<[\w-]+(?:\s[^>]*)?>/gu)].map(([tag]) => tag).filter((tag) => pattern.test(tag)).map(attributes);

/** The in-place failure (docs/ui-style.md section 9): Vuetify's tonal, compact error alert. */
export const PLACE_ALERT = /class="v-alert[^"]*v-alert--density-compact[^"]*v-alert--variant-tonal/u;

/** A button that keeps its focus while its action runs: marked unavailable, never `disabled`. */
export const keepsFocus = (button) => [button === null ? "missing" : "disabled" in button ? "disabled" : "enabled", button?.["aria-disabled"]];
