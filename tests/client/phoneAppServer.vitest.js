import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NO_APP_CREDENTIALS, configureAppCredentials } from "@jskit-ai/http-runtime/client";
import { setClientAppConfig } from "@jskit-ai/kernel/client";
import { bareMount } from "./bareMount.js";
import { rendered } from "./ssrRendered.js";
import { nextTurn } from "./settle.js";

// Inside a phone app the screens come from the app, not the server (D-251): a request a screen reads itself (a file's
// preview, an old page's words, an upload, a picture copied) goes to the app's server with the app's sign-in (JSKIT's
// appFetch and serverUrl), and an address a screen draws from a server path (a page's frame, a template's app logos)
// is the server's. The phone app is a stand-in: Capacitor saying it's native, the app's server address in its config,
// and its sign-in a token; the network is a stand-in recording each request.
const SERVER = "https://mercbot.example";
const frames = vi.hoisted(() => ({ src: "" }));
vi.mock("../../src/components/mercbot/filesApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  pagesApi: { frame: async () => ({ src: frames.src }), tick: async () => ({}) }
}));
// The page's CSRF token, read from its session (httpClient.js), and a file's signed link (serverAddress.js, its own test).
vi.mock("../../src/components/mercbot/httpClient.js", async (importOriginal) => ({ ...(await importOriginal()), csrfToken: async () => "csrf-1" }));
vi.mock("../../src/components/mercbot/serverAddress.js", () => ({ serverAddress: () => "" }));
vi.mock("../../src/components/mercbot/useViewerFocus.js", () => ({ useViewerFocus: () => {} }));
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report() {} }) }));

const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { sendToFolder } = await import("../../src/components/mercbot/filesApi.js");
const { copyPictureToClipboard } = await import("../../src/components/mercbot/messageMenus.js");
const { default: MercbotFileViewer } = await import("../../src/components/mercbot/MercbotFileViewer.vue");
const { default: MercbotMarkdownPage } = await import("../../src/components/mercbot/MercbotMarkdownPage.vue");
const { default: MercbotPageFrame } = await import("../../src/components/mercbot/MercbotPageFrame.vue");
const { default: TemplateContents } = await import("../../src/components/templates/TemplateContents.vue");

/** Each request sent: its address, what it carried to sign in, and whether it sent the browser's cookies. */
let sent = [];
/** The network's answer to each request: `body` as JSON, or a PNG picture. */
const answer = (body) => ({ ok: true, status: 200, json: async () => body, blob: async () => new Blob(["png"], { type: "image/png" }) });

beforeEach(() => {
  sent = [];
  setCurrentHome("rossi");
  vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
  setClientAppConfig({ mobile: { enabled: true, apiBaseUrl: SERVER } });
  configureAppCredentials({ ...NO_APP_CREDENTIALS, active: true, serverOrigin: SERVER, authorization: async () => "Bearer app-token" });
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal("fetch", async (url, init = {}) => {
    sent.push([url, init.headers?.authorization ?? null, init.credentials]);
    return answer({ kind: "text", text: "Hello", more: false });
  });
});
afterEach(() => {
  configureAppCredentials(NO_APP_CREDENTIALS);
  setClientAppConfig({});
});

/** A request as the app sends it to its server: the server's address, the app's token and no cookies. */
const toServer = (path) => [`${SERVER}${path}`, "Bearer app-token", "omit"];

describe("a screen's own request inside a phone app (D-251)", () => {
  it("reads a file's preview in the viewer from the app's server, signed in as the app", async () => {
    const viewer = bareMount(MercbotFileViewer, { botId: "7", chatId: "5", file: { path: "/files/chat/notes.md", name: "notes.md" } });
    await nextTurn();
    expect([sent, viewer.setup.preview]).toEqual([
      [toServer("/api/w/rossi/files/preview?path=%2Ffiles%2Fchat%2Fnotes.md&chat=5&bot=7")],
      { kind: "text", text: "Hello", more: false }
    ]);
    viewer.unmount();
  });

  it("reads an old Markdown page's words from the app's server, signed in as the app", async () => {
    const page = bareMount(MercbotMarkdownPage, { botId: "7", path: "/files/bot/Pages/list.md" });
    await nextTurn();
    expect([sent, page.setup.problem, page.setup.html]).toEqual([
      [toServer("/api/w/rossi/files/preview?path=%2Ffiles%2Fbot%2FPages%2Flist.md&bot=7")],
      "",
      "<p>Hello</p>\n"
    ]);
    page.unmount();
  });

  // A file goes up by XMLHttpRequest (uploadFile.js), which sends no cookie when it carries the app's sign-in.
  it("sends a file to the app's server, signed in as the app, with the page's CSRF token", async () => {
    const headers = [];
    vi.stubGlobal("XMLHttpRequest", class {
      upload = {};
      headers = {};
      open(method, address) {
        this.address = address;
      }
      setRequestHeader(name, value) {
        this.headers[name] = value;
      }
      send() {
        sent.push([this.address, this.headers.authorization, this.withCredentials ? "include" : "omit"]);
        headers.push(this.headers["csrf-token"]);
        Object.assign(this, { status: 200, responseText: JSON.stringify({ path: "/files/bot/Knowledge/prices.txt" }) });
        this.onload();
      }
    });
    const uploaded = await sendToFolder("7", new File(["prices"], "prices.txt"), "Knowledge", null);
    expect([sent, headers, uploaded]).toEqual([
      [toServer("/api/w/rossi/files/upload?folder=Knowledge&bot=7")], ["csrf-1"], { path: "/files/bot/Knowledge/prices.txt" }
    ]);
  });

  // A picture already in the page (data:) carries no sign-in: JSKIT 0.2.170 signs only the app's own server.
  it("copies a server's picture from the app's server, signed in as the app, and a picture already whole as it is, signed in to nothing", async () => {
    const copied = [];
    vi.stubGlobal("ClipboardItem", class { constructor(items) { this.items = items; } });
    vi.stubGlobal("navigator", { clipboard: { write: async ([item]) => { copied.push((await item.items["image/png"]).type); } } });
    await copyPictureToClipboard("/api/w/rossi/files/content?path=%2Ffiles%2Fchat%2Fcat.png&chat=5");
    await copyPictureToClipboard("data:image/png;base64,iVBORw0KGgo=");
    expect([sent, copied]).toEqual([
      [toServer("/api/w/rossi/files/content?path=%2Ffiles%2Fchat%2Fcat.png&chat=5"), ["data:image/png;base64,iVBORw0KGgo=", null, "omit"]],
      ["image/png", "image/png"]
    ]);
  });
});

describe("an address a screen draws inside a phone app (D-251)", () => {
  it("shows a page kept on the server at the app's server, and a page's own address as it is", async () => {
    const shown = [];
    for (const src of ["/api/w/rossi/pages/7/view/41?sig=abc", "https://pages.example/p/41?sig=abc"]) {
      frames.src = src;
      const frame = bareMount(MercbotPageFrame, { botId: "7", chatId: "9", path: "/files/chat/Pages/plan.html" });
      await nextTurn();
      shown.push(frame.setup.src);
      frame.unmount();
    }
    expect(shown).toEqual([`${SERVER}/api/w/rossi/pages/7/view/41?sig=abc`, "https://pages.example/p/41?sig=abc"]);
  });

  it("draws a template's app logos from the app's server, its own picture too (catalogue.js gives it as a path), and a picture in the page as it is", async () => {
    const template = { instructions: "", skills: [], routines: [], apps: [
      { id: "gmail", name: "Gmail" },
      { id: "notion", name: "Notion", logoImage: "/api/plugins/notion/logo.png" },
      { id: "kept", name: "Kept", logoImage: "data:image/png;base64,AAAA" }
    ] };
    const { html } = await rendered(TemplateContents, { template, all: true });
    expect([...html.matchAll(/<img src="([^"]*)"/gu)].map(([, src]) => src)).toEqual([
      `${SERVER}/api/plugins/gmail/logo.svg?tile=1`, `${SERVER}/api/plugins/notion/logo.png`, "data:image/png;base64,AAAA"
    ]);
  });
});
