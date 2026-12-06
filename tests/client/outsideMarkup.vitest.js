import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { NO_APP_CREDENTIALS, configureAppCredentials } from "@jskit-ai/http-runtime/client";
import { setClientAppConfig } from "@jskit-ai/kernel/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// What comes from outside and is drawn or fetched by a chat's screens stays what it is (security pass): a link a
// provider, an app or a bot's page names opens only a web address, never script in Mercbot's page; an old Markdown page
// can't make checklist boxes or markup of its own by writing a box's mark; and a picture copied inside a phone app is
// fetched with the app's sign-in only from the app's server. The app cards are stand-ins (they read the apps' routes);
// the network and the phone app are stand-ins recording each request.
vi.mock("../../src/components/apps/MercbotViewCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotAppDraftCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotFieldRemovalCard.vue", () => ({ default: { render: () => null } }));
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report() {} }) }));
const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { copyPictureToClipboard } = await import("../../src/components/mercbot/messageMenus.js");
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");
const { default: MercbotMarkdownPage } = await import("../../src/components/mercbot/MercbotMarkdownPage.vue");

/** `component`'s HTML once `drive` has run on its own state, without Vue's scoped-style marks. */
async function render(component, props, drive = () => {}) {
  const app = createSSRApp({ render: () => h(component, props) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.mixin({ async serverPrefetch() { if (this.$.type === component) await drive(this.$.setupState); } });
  return (await renderToString(app)).replace(/ data-v-[0-9a-f]+(="")?/gu, "");
}
/** Each link's opening tag in `html`. */
const links = (html) => [...html.matchAll(/<a\s[^>]*>/gu)].map(([tag]) => tag);

afterEach(() => {
  configureAppCredentials(NO_APP_CREDENTIALS);
  setClientAppConfig({});
  vi.unstubAllGlobals();
});

describe("a link from outside in a chat", () => {
  const CHAT = { id: "9", kind: "public", title: null, directBotId: null, people: [{ userId: "1", name: "Anna Rossi" }], bots: [] };
  const line = (id, kind, body) => ({ id, kind, role: "system", authorUserId: null, authorBotId: null, body, createdAt: "2026-11-22T10:00:00.000Z" });
  const timeline = (messages) => render(MercbotTimeline, { chat: CHAT, me: "1", messages });
  beforeEach(() => setCurrentHome("rossi"));

  it("opens an event's page only at a web address: a javascript: or data: one shows its words, with no link", async () => {
    const event = (id, link) => line(id, "event", { text: "Added to your calendar", link, linkText: "Open the event" });
    const html = await timeline([
      event("1", "javascript:alert(document.domain)"),
      event("2", " JavaScript:alert(1)"),
      event("3", "data:text/html,<script>alert(1)</script>"),
      event("4", "https://calendar.google.com/event?eid=abc")
    ]);
    expect(links(html)).toEqual(['<a href="https://calendar.google.com/event?eid=abc" target="_blank" rel="noopener" class="mb-timeline__event-link">']);
    expect(html.match(/Added to your calendar/gu)?.length).toBe(4);
  });

  it("opens a Drive file only at a web address: one at a javascript: address shows its name, with no link", async () => {
    const html = await timeline([line("1", "drive_files", {
      account: "anna@rossi.example",
      app: { id: "google-drive", name: "Google Drive" },
      files: [
        { id: "a", name: "Budget", link: "javascript:alert(document.domain)" },
        { id: "b", name: "Plans", link: "https://docs.google.com/document/d/b" }
      ]
    })]);
    expect(links(html)).toEqual(['<a href="https://docs.google.com/document/d/b" target="_blank" rel="noopener" class="mb-drive-files__name">']);
    expect([...html.matchAll(/class="mb-drive-files__name"[^>]*>([^<]*)</gu)].map(([, name]) => name)).toEqual(["Budget", "Plans"]);
  });

  // Quality pass: a date the provider gave that can't be read leaves that file's line without it; the chat still draws.
  it("lists a Drive file whose date can't be read without its date, the chat still drawn", async () => {
    const html = await timeline([line("1", "drive_files", {
      account: "anna@rossi.example",
      app: { id: "google-drive", name: "Google Drive" },
      files: [{ id: "a", name: "Budget", kind: "Spreadsheet", modified: "last Tuesday", link: "https://docs.google.com/spreadsheets/d/a" }]
    })]);
    expect([...html.matchAll(/class="mb-drive-files__meta"[^>]*>([^<]*)</gu)].map(([, meta]) => meta)).toEqual(["Spreadsheet"]);
  });
});

describe("an old Markdown page's checklist boxes", () => {
  /** The page's article as drawn from `text`, as the server answers its preview. */
  async function pageOf(text) {
    vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, json: async () => ({ text }) }));
    const html = await render(MercbotMarkdownPage, { botId: "7", path: "/files/bot/Pages/plan.md" }, (setup) => setup.load());
    return /<div class="mb-rich">([\s\S]*?)<\/div>/u.exec(html)?.[1] ?? "";
  }

  it("are the page's own items only: a box's mark written in the page stays words, in a link's title and in its text", async () => {
    const mark = "⟦box:0:1⟧";
    const article = await pageOf(`- [ ] Buy milk\n- [t](https://shop.example "${mark}") and ${mark}`);
    expect(article).toBe(
      "<ul>\n" +
        '<li><input type="checkbox" class="mb-md-page__box" data-line="0" aria-label="Done: Buy milk"> Buy milk</li>\n' +
        `<li><a href="https://shop.example" title="${mark}" target="_blank" rel="noopener noreferrer" class="mb-link">t</a> and ${mark}</li>\n` +
        "</ul>\n"
    );
  });
});

describe("a picture copied inside a phone app", () => {
  const SERVER = "https://mercbot.example";

  it("is fetched with the app's sign-in from the app's server only: another site's picture isn't fetched", async () => {
    const sent = [];
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
    setClientAppConfig({ mobile: { enabled: true, apiBaseUrl: SERVER } });
    configureAppCredentials({ ...NO_APP_CREDENTIALS, active: true, serverOrigin: SERVER, authorization: async () => "Bearer app-token" });
    vi.stubGlobal("fetch", async (url, init = {}) => {
      sent.push([url, init.headers?.authorization ?? null]);
      return { ok: true, status: 200, blob: async () => new Blob(["png"], { type: "image/png" }) };
    });
    vi.stubGlobal("ClipboardItem", class { constructor(items) { this.items = items; } });
    vi.stubGlobal("navigator", { clipboard: { write: async ([item]) => { await item.items["image/png"]; } } });
    const outcomes = [];
    for (const src of ["https://elsewhere.example/cat.png", "//elsewhere.example/cat.png", `${SERVER}/api/w/rossi/files/content?path=%2Ffiles%2Fchat%2Fcat.png&sig=s`]) {
      outcomes.push(await copyPictureToClipboard(src).then(() => "copied", (error) => error.message));
    }
    expect([outcomes, sent]).toEqual([
      [
        'serverUrl() takes a server path starting with "/", not "https://elsewhere.example/cat.png".',
        'serverUrl() takes a server path starting with "/", not "//elsewhere.example/cat.png".',
        "copied"
      ],
      [[`${SERVER}/api/w/rossi/files/content?path=%2Ffiles%2Fchat%2Fcat.png&sig=s`, "Bearer app-token"]]
    ]);
  });
});
