import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// Connect apps while its list is on its way: the loading state shows, never the sentences of an empty list, which are
// only for a home whose answer really is empty.
const list = vi.hoisted(() => ({ answer: null }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  // The list's answer: held open (a promise that never settles) or given.
  pluginsApi: new Proxy({ list: () => list.answer }, { get: (api, name) => api[name] || (async () => ({})) }),
  openSignIn: () => {}
}));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { computed } = await import("vue");
  return { useHomes: () => ({ current: computed(() => ({ name: "Rossi family", role: "owner" })) }) };
});
vi.mock("vue-router", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useRoute: () => ({ query: {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
// The modal's dialog renders its content in place, as it does once it's open in a browser (on the server Vuetify's
// overlays render nothing).
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { VDialog: defineComponent({ name: "VDialog", setup: (_props, { slots }) => () => render("div", { class: "v-dialog" }, slots.default?.()) }) };
});

const { default: MercbotAppsModal } = await import("../../src/components/mercbot/MercbotAppsModal.vue");

async function rendered(props) {
  const app = createSSRApp({ render: () => h(MercbotAppsModal, { modelValue: true, ...props }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  return (await renderToString(app)).replaceAll("&#39;", "'");
}

const EMPTY_SENTENCES = ["No apps added yet.", "Skills your bots learn will show up here.", "Nothing here yet."];
const settled = (html) => EMPTY_SENTENCES.filter((sentence) => html.includes(sentence));

describe("Connect apps while its list loads", () => {
  it("shows the loading state on Your apps and skills, and none of the empty sentences", async () => {
    list.answer = new Promise(() => {});
    const html = await rendered({ startPage: "manage" });
    expect(html).toContain("Your apps and skills");
    expect(html).toContain("mb-apps-modal__skeleton");
    expect(settled(html)).toEqual([]);
  });

  it("shows the loading state on the catalogue, with no empty section", async () => {
    list.answer = new Promise(() => {});
    const html = await rendered({});
    expect(html).toContain("mb-apps-modal__skeleton");
    expect(settled(html)).toEqual([]);
  });
});

describe("An app's tools", () => {
  const gmail = {
    id: "gmail", name: "Gmail", category: "Email", installed: true, skills: [], credentials: null,
    info: { capabilities: "Read and send email", developer: "Google", website: "" },
    accounts: [{ id: "7", status: "connected", label: "pat@example.com" }],
    actions: [{ id: "send", name: "Send email", enabled: true }, { id: "read", name: "Read email", enabled: false }]
  };

  /** The app's page with its Tools open, for someone who manages the home or not. */
  async function tools(managesHome) {
    list.answer = Promise.resolve({ plugins: [gmail], skills: [], managesHome });
    const app = createSSRApp({ render: () => h(MercbotAppsModal, { modelValue: true, appId: "gmail" }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({
      async serverPrefetch() {
        if (this.$.type !== MercbotAppsModal) return;
        await vi.waitFor(() => expect(this.$.setupState.current?.id).toBe("gmail"));
        this.$.setupState.toolsOpen = true;
      }
    });
    return (await renderToString(app)).replaceAll("&#39;", "'");
  }

  it("are switched by the home's owners and admins; a member sees each one's state and who can switch it, as the server says", async () => {
    const owner = await tools(true);
    expect(owner.match(/role="switch"/gu)).toHaveLength(2);
    expect(owner).not.toContain("aria-disabled");
    expect(owner).not.toContain("An owner or admin of the home switches its tools.");
    const member = await tools(false);
    expect(member.match(/role="switch"/gu)).toHaveLength(2);
    expect(member.match(/aria-disabled="true"/gu)).toHaveLength(2);
    expect(member).toContain("An owner or admin of the home switches its tools.");
  });
});

// Connect apps is a dialog named by the page it shows, and each app's badge (D-33) shows its word to everyone ("Beta",
// "Tested", "Works well", never a glyph such as "b") and says what it means to a screen reader.
describe("Connect apps for a screen reader", () => {
  const notion = { id: "notion", name: "Notion", category: "Productivity", badge: "b", installed: false, skills: [], accounts: [], actions: [], info: {} };

  /** The dialog's opening tag on the page `props` opens. */
  async function dialogOf(props) {
    list.answer = Promise.resolve({ plugins: [notion], skills: [], managesHome: true });
    const app = createSSRApp({ render: () => h(MercbotAppsModal, { modelValue: true, ...props }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({
      async serverPrefetch() {
        if (this.$.type === MercbotAppsModal) await vi.waitFor(() => expect(this.$.setupState.loaded).toBe(true));
      }
    });
    return (await renderToString(app)).replaceAll("&#39;", "'").replace(/ data-v-[0-9a-f]+/gu, "");
  }

  it("names the dialog by its page: Connect apps, Your apps and skills, or the app open", async () => {
    expect(await dialogOf({})).toMatch(/<div class="mb-apps-modal[^"]*" role="dialog" aria-label="Connect apps">/u);
    expect(await dialogOf({ startPage: "manage" })).toMatch(/<div class="mb-apps-modal[^"]*" role="dialog" aria-label="Your apps and skills">/u);
    expect(await dialogOf({ appId: "notion" })).toMatch(/<div class="mb-apps-modal[^"]*" role="dialog" aria-label="Notion">/u);
  });

  it("shows a Beta app's badge as its word, with what it means as its name, on the app's page, and not on every catalogue row", async () => {
    const badge = /<span class="mb-badge" role="img" aria-label="Beta: built, not yet tested by hand" title="Beta: built, not yet tested by hand">Beta<\/span>/gu;
    // The catalogue lists Notion twice (under Recommended for you and in its category), with no Beta: it tells no row
    // apart (UX pass).
    expect((await dialogOf({})).match(badge)).toBeNull();
    expect((await dialogOf({ appId: "notion" })).match(badge)).toHaveLength(1);
  });
});

// Connect apps whose list didn't load: it says so in place, in the server's words when it refused, with Try again,
// never the sentences of an empty list, nor a skill "deleted" that was only not read.
describe("Connect apps when its list didn't load", () => {
  /** The page `props` opens once the list's read has failed with `error`, and the failures handed to the shell. */
  async function failedWith(error, props = {}) {
    list.answer = Promise.reject(error);
    list.answer.catch(() => {});
    const failures = [];
    const app = createSSRApp({ render: () => h(MercbotAppsModal, { modelValue: true, onFailure: (cause) => failures.push(cause), ...props }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({
      async serverPrefetch() {
        if (this.$.type === MercbotAppsModal) await vi.waitFor(() => expect(this.$.setupState.loaded).toBe(true));
      }
    });
    const html = (await renderToString(app)).replaceAll("&#39;", "'");
    return { html, text: html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " "), failures };
  }
  const ALERT = /class="v-alert[^"]*v-alert--density-compact[^"]*v-alert--variant-tonal/u;

  it("says so on the catalogue and on Your apps and skills, with Try again, and none of the empty sentences", async () => {
    const offline = Object.assign(new TypeError("Failed to fetch"), { status: 0 });
    for (const props of [{}, { startPage: "manage" }]) {
      const { html, text, failures } = await failedWith(offline, props);
      expect(html).toMatch(ALERT);
      expect(text).toContain("Your apps and skills didn't load. Try again");
      expect([settled(html), html.includes("mb-apps-modal__skeleton"), failures]).toEqual([[], false, []]);
    }
  });

  it("says the server's refusal when it refused", async () => {
    const { text } = await failedWith(Object.assign(new Error("Only the home's people can see its apps."), { status: 403 }));
    expect(text).toContain("Only the home's people can see its apps. Try again");
  });

  it("doesn't say a linked skill was deleted when the list didn't load", async () => {
    const { html } = await failedWith(Object.assign(new TypeError("Failed to fetch"), { status: 0 }), { skillId: "s1" });
    expect(html).not.toContain("That skill has been deleted.");
  });
});

// Connect apps calls what it lists apps, never by the code's word for them (User experience pass): its search's
// heading, and Your apps and skills' Show all.
describe("Connect apps' words for what it lists", () => {
  const app = (index) => ({ id: `app${index}`, name: `App ${index}`, category: "Productivity", badge: "b", installed: true, connectors: [], skills: [], accounts: [], actions: [], info: {} });

  async function page(props, drive = () => {}) {
    list.answer = Promise.resolve({ plugins: Array.from({ length: 8 }, (_, index) => app(index + 1)), skills: [], managesHome: true });
    const shown = createSSRApp({ render: () => h(MercbotAppsModal, { modelValue: true, ...props }) });
    shown.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    shown.mixin({
      async serverPrefetch() {
        if (this.$.type !== MercbotAppsModal) return;
        await vi.waitFor(() => expect(this.$.setupState.loaded).toBe(true));
        drive(this.$.setupState);
      }
    });
    return (await renderToString(shown)).replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ");
  }

  it("heads the apps its search finds Apps", async () => {
    const words = await page({}, (setup) => { setup.query = "App"; });
    expect(words).toContain(" Apps App 1 ");
    expect(words).not.toContain("Plugins");
  });

  it("offers Show all 8 apps on Your apps and skills", async () => {
    const words = await page({ startPage: "manage" });
    expect(words).toContain("Show all 8 apps");
    expect(words).not.toContain("plugins");
  });
});
