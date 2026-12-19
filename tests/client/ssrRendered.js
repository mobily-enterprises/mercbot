import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { theme } from "../../src/theme/index.js";

// A component rendered with the app's Vuetify, as the person would see it, after `drive` has done with its own state
// (setup's refs and functions) what the person or its reads would: a read started, a press, a reply. The client tests
// compile components for the server, so a component's onMounted never runs here; `drive` starts what it would start.
// The window is Vuetify's server default (0 wide, so a phone's) unless `clientWidth` (and `clientHeight`) size it, and
// the page provides the component what `provide` holds (key: value). The app registers `components` and `directives`
// (name: definition) as main.js registers the page's own (a RouterLink, v-pending), and with `quiet` says none of Vue's
// warnings.

/**
 * @param {object} component
 * @param {Record<string, unknown>} [props]
 * @param {(setup: Record<string, any>) => unknown} [drive]
 * @param {{ clientWidth?: number, clientHeight?: number, provide?: Record<string, unknown>, components?: Record<string, object>, directives?: Record<string, object>, quiet?: boolean }} [page]
 */
export async function rendered(component, props = {}, drive = () => {}, { clientWidth, clientHeight, provide = {}, components = {}, directives = {}, quiet = false } = {}) {
  let setup = null;
  const app = createSSRApp({ render: () => h(component, props) });
  for (const [key, value] of Object.entries(provide)) app.provide(key, value);
  for (const [name, registered] of Object.entries(components)) app.component(name, registered);
  for (const [name, registered] of Object.entries(directives)) app.directive(name, registered);
  if (quiet) app.config.warnHandler = () => {};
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

/** The words of every element whose opening tag matches `pattern`, each read to its own closing tag. */
export function wordsIn(html, pattern) {
  const found = [];
  for (const opening of html.matchAll(/<([\w-]+)(?:\s[^>]*)?>/gu)) {
    if (!pattern.test(opening[0])) continue;
    const start = opening.index + opening[0].length;
    const tags = new RegExp(`<(/?)${opening[1]}(?:\\s[^>]*)?>`, "gu");
    tags.lastIndex = start;
    let depth = 1;
    let tag = null;
    while (depth && (tag = tags.exec(html))) depth += tag[1] ? -1 : 1;
    found.push(textOf(html.slice(start, tag ? tag.index : html.length)));
  }
  return found;
}

// The elements that have no closing tag.
const VOID_ELEMENTS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

/** The attributes of each element directly inside the first element whose opening tag matches `pattern`, or null. */
export function childrenIn(html, pattern) {
  const opening = [...html.matchAll(/<[\w-]+(?:\s[^>]*)?>/gu)].find(([tag]) => pattern.test(tag));
  if (!opening) return null;
  const children = [];
  const tags = /<(\/?)([\w-]+)(?:\s[^>]*)?>/gu;
  tags.lastIndex = opening.index + opening[0].length;
  let depth = 0;
  for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
    if (tag[1]) {
      if (depth === 0) break;
      depth -= 1;
      continue;
    }
    if (depth === 0) children.push(attributes(tag[0]));
    if (!VOID_ELEMENTS.has(tag[2]) && !tag[0].endsWith("/>")) depth += 1;
  }
  return children;
}

/** The attributes of every element whose opening tag matches `pattern`. */
export const elements = (html, pattern) => [...html.matchAll(/<[\w-]+(?:\s[^>]*)?>/gu)].map(([tag]) => tag).filter((tag) => pattern.test(tag)).map(attributes);

/** The in-place failure (docs/ui-style.md section 9): Vuetify's tonal, compact error alert. */
export const PLACE_ALERT = /class="v-alert[^"]*v-alert--density-compact[^"]*v-alert--variant-tonal/u;

/** A button that keeps its focus while its action runs: marked unavailable, never `disabled`. */
export const keepsFocus = (button) => [button === null ? "missing" : "disabled" in button ? "disabled" : "enabled", button?.["aria-disabled"]];

/** How many chip filter checks show: Vuetify renders every chip's and hides all but the chosen one's (v-show). */
export const shownChecks = (html) => elements(html, /class="v-chip__filter"/u).filter((tag) => !/display:\s*none/u.test(tag.style || "")).length;
