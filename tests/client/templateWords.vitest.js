import { describe, expect, it, vi } from "vitest";
import { elements, rendered, textOf } from "./ssrRendered.js";

// Templates are named one way (normal-mode cleanup, D-98's own word): "Mercbot's templates" and "your home's
// templates", never Mercbot's "library" or a "gallery"; Library is only a bot card's tab, what the bot made. The home's
// template routes are stand-ins.
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("../../src/components/mercbot/MercbotTemplateDraft.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/templates/TemplateBrowser.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: { homeTemplates: async () => ({ templates: [{ id: "4", tag: "dinners", description: "Plans dinners", usedBy: 0 }], canManage: true }) }
}));
const { default: MercbotTemplateTag } = await import("../../src/components/mercbot/MercbotTemplateTag.vue");
const { default: MercbotSettingsTemplates } = await import("../../src/components/mercbot/MercbotSettingsTemplates.vue");
const { default: MercbotDescribeBox } = await import("../../src/components/mercbot/MercbotDescribeBox.vue");
const { default: TemplateGallery } = await import("../../src/components/templates/TemplateGallery.vue");

describe("Mercbot's templates", () => {
  it("are the public page's heading", async () => {
    const { html } = await rendered(TemplateGallery, {}, () => {}, { components: { RouterLink: { render: () => null } } });
    expect(/<h1[^>]*>([^<]*)<\/h1>/u.exec(html)?.[1]).toBe("Mercbot's templates");
  });

  it("name a bot's tag of one of them to a screen reader", async () => {
    const { html } = await rendered(MercbotTemplateTag, { bot: { template: { tag: "meals", source: "library", description: "Plans meals" } } });
    expect(elements(html, /class="mb-ttag /u)[0]["aria-label"]).toBe("Template meals, one of Mercbot's templates");
  });

  it("are where Add bots' Describe what you need picks bots from", async () => {
    const { html } = await rendered(MercbotDescribeBox, { modelValue: "" });
    expect(textOf(/<span class="mb-describe__hint">[^<]*<\/span>/u.exec(html)?.[0])).toBe("Mercbot picks bots from its templates and writes new ones where nothing fits. You check them before any is added.");
  });
});

describe("your home's templates", () => {
  it("say in Settings that Mercbot's templates are in Add bots", async () => {
    const { html } = await rendered(MercbotSettingsTemplates, {}, (setup) => setup.load());
    expect(textOf(html)).toContain("Changes to a template reach every bot that uses it from its next reply. Mercbot's templates are in Add bots, under One bot.");
  });
});
