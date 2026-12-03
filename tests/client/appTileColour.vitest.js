import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it } from "vitest";
import { theme } from "../../src/theme/index.js";
import AppTile from "../../src/components/apps/AppTile.vue";

// An app's tile is its colour with its picture drawn on it (D-141). A black (Ink) tile is drawn as a black bot is
// (docs/ui-style.md, section 11, accent.js resolveBotColor): the scheme's inverse surface with its picture in
// inverse-on-surface, so in dark it is near-white rather than a black square lost on a near-black page; any other
// colour is itself, its picture white.
const options = createMaterialVuetifyOptions(theme);
async function tile(color, dark) {
  const app = createSSRApp({ render: () => h(AppTile, { icon: "school", color, size: 44 }) });
  app.use(createVuetify({ ...options, theme: { ...options.theme, defaultTheme: dark ? "dark" : "light" }, ssr: true }));
  const html = await renderToString(app);
  const fill = /class="v-avatar[^"]*"[^>]*style="[^"]*background-color:\s*([^;"]+)/u.exec(html)?.[1]?.trim().toUpperCase();
  const ink = /<i[^>]*class="[^"]*v-icon[^"]*"[^>]*style="[^"]*color:\s*([^;"]+)/u.exec(html)?.[1]?.trim().toUpperCase();
  return [fill, ink];
}
const scheme = (dark) => createVuetify({ ...options, theme: { ...options.theme, defaultTheme: dark ? "dark" : "light" } }).theme.current.value.colors;

describe("an app's tile", () => {
  it("draws a black tile in dark as the inverse surface, near-white, with its picture in inverse-on-surface", async () => {
    const colors = scheme(true);
    expect(await tile("#1C1C1C", true)).toEqual([colors["inverse-surface"].toUpperCase(), colors["inverse-on-surface"].toUpperCase()]);
  });

  it("draws a black tile in light as a black bot is, the inverse surface", async () => {
    const colors = scheme(false);
    expect(await tile("#1C1C1C", false)).toEqual([colors["inverse-surface"].toUpperCase(), colors["inverse-on-surface"].toUpperCase()]);
  });

  it("draws any other colour as itself, with its picture white, in dark too", async () => {
    expect(await tile("#1E5BD8", true)).toEqual(["#1E5BD8", "#FFFFFF"]);
  });
});
