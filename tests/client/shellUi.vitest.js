import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { provideShellUi, SHELL_UI_KEY } from "@jskit-ai/shell-web/client/ui";
import { describe, expect, it } from "vitest";
import { theme } from "../../src/theme/index.js";
import { shellUi } from "../../src/shellUi.js";
import MercbotDialogFrame from "../../src/components/mercbot/MercbotDialogFrame.vue";
import MercbotUiButton from "../../src/components/mercbot/MercbotUiButton.vue";

// JSKIT's own screens in Mercbot's look (src/shellUi.js, docs/ui-style.md section 6): the kit JSKIT's shell-web takes, with
// Mercbot's button, dialog frame and a class on its type scale for every text role, and the button drawing each emphasis
// and tone as Mercbot's pill or its text button, with whatever a JSKIT view gives it passed through.
async function button(props = {}, label = "Sign in") {
  const app = createSSRApp({ render: () => h(MercbotUiButton, props, () => label) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  return (await renderToString(app)).replace(/ data-v-[0-9a-f]+|<!--[[\]]-->/gu, "");
}

describe("Mercbot's UI kit for JSKIT's screens", () => {
  it("passes shell-web's own check, with Mercbot's button and frame and a scale class for every text role", () => {
    const provided = new Map();
    provideShellUi({ provide: (key, value) => provided.set(key, value) }, shellUi);
    const kit = provided.get(SHELL_UI_KEY);
    expect(kit.Button).toBe(MercbotUiButton);
    expect(kit.Dialog).toBe(MercbotDialogFrame);
    expect(Object.keys(kit.text).sort()).toEqual(["body", "caption", "heading", "lead", "strong", "subheading", "title"]);
    for (const classes of Object.values(kit.text)) {
      expect(classes).toMatch(/^mb-text-(12|13|14|15|18|22)( mb-text-strong)?$/u);
    }
  });

  // Each emphasis and tone as Mercbot's pill, its whole opening tag.
  it.each([
    ["a main action as the dark pill", { emphasis: "high" }, '<button type="button" class="mb-set-pill mb-set-pill--dark">'],
    ["a main action as the dark pill, whatever its tone and size", { emphasis: "high", tone: "neutral", size: "large" }, '<button type="button" class="mb-set-pill mb-set-pill--dark">'],
    ["a medium action as the neutral pill", {}, '<button type="button" class="mb-set-pill">'],
    ["a subtle action as the neutral pill", { emphasis: "subtle", tone: "neutral" }, '<button type="button" class="mb-set-pill">'],
    ["a danger action as the danger pill", { emphasis: "high", tone: "danger" }, '<button type="button" class="mb-set-pill mb-set-pill--danger">'],
    ["a submit for another form", { emphasis: "high", type: "submit", form: "code-form" }, '<button type="submit" class="mb-set-pill mb-set-pill--dark" form="code-form">'],
    ["a link", { href: "/auth/login" }, '<a href="/auth/login" class="mb-set-pill">'],
    ["the container's width", { emphasis: "high", block: true }, '<button type="button" class="mb-set-pill mb-set-pill--dark mb-set-pill--block">'],
    ["with what a view passes through", { "data-testid": "auth-submit", "aria-label": "Sign in now" }, '<button type="button" class="mb-set-pill" data-testid="auth-submit" aria-label="Sign in now">']
  ])("draws %s", async (_what, props, opening) => {
    expect((await button(props)).match(/^<[^>]*>/u)?.[0]).toBe(opening);
  });

  it("draws a low-emphasis action as a text button", async () => {
    expect(await button({ emphasis: "low" })).toMatch(/^<button type="button" class="v-btn[^"]*v-btn--variant-text/u);
  });

  it("draws a low-emphasis danger in the error colour", async () => {
    expect(await button({ emphasis: "low", tone: "danger" })).toMatch(/^<button type="button" class="v-btn[^"]*text-error/u);
  });

  it("draws a low-emphasis link as a link", async () => {
    expect(await button({ emphasis: "low", href: "/" })).toMatch(/^<a [^>]*href="\/"/u);
  });

  it("draws a disabled action disabled", async () => {
    expect(await button({ disabled: true })).toBe('<button type="button" class="mb-set-pill" disabled><!---->Sign in</button>');
  });

  it("draws a running action with its progress before its words", async () => {
    expect(await button({ emphasis: "high", pending: true })).toMatch(/^<button type="button" class="mb-set-pill mb-set-pill--dark"><div class="v-progress-circular v-progress-circular--indeterminate[^>]*>.*<\/div>Sign in<\/button>$/u);
  });

  it("draws an action's icon before its words", async () => {
    expect(await button({ icon: "$refresh" })).toMatch(/^<button type="button" class="mb-set-pill"><i [^>]*class="[^"]*v-icon[^>]*><svg/u);
  });
});
