import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";

// What a chat's timeline asks the server for as a page of its messages shows (D-112, data pass): on the web, a message's
// pictures, screenshots, files, charts and voice memos are addresses the browser loads itself, so a page of 120
// messages sends the requests a page of 6 does. The network and the signing of links are stand-ins that note what
// they're asked; the browser's audio and streams note nothing. The Vault cards a page shows read their items together
// (D-263): one request for up to 50 of them, the Vault's own limit.
const signing = vi.hoisted(() => ({ asked: [] }));
vi.mock("@jskit-ai/http-web/client", async (importOriginal) => ({
  ...(await importOriginal()),
  signedUrls: async (paths) => new Map(paths.map((path) => {
    signing.asked.push(path);
    return [path, `https://server.example/api/session/link/${signing.asked.length}`];
  }))
}));
// The app cards read the apps' routes as they show; none is in these pages.
vi.mock("../../src/components/apps/MercbotViewCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => ({ default: { render: () => null } }));
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");

let sent = [];
beforeEach(() => {
  sent = [];
  signing.asked = [];
  setCurrentHome("rossi");
  vi.stubGlobal("Audio", class { addEventListener() {} pause() {} });
  vi.stubGlobal("EventSource", class { addEventListener() {} close() {} });
  vi.stubGlobal("fetch", async (url) => {
    sent.push(String(url));
    const answer = String(url).includes("/vault") ? { items: [] } : { blocked: [] };
    return { ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), json: async () => answer, text: async () => JSON.stringify(answer) };
  });
});
afterEach(() => vi.unstubAllGlobals());

const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false, waitingTask: null };
const CHAT = { id: "9", kind: "private", title: null, directBotId: "7", people: [{ userId: "1", name: "Anna Rossi" }], bots: [CHEF] };
let next = 0;
const card = (kind, body) => ({ id: String(++next), kind, role: "bot", authorUserId: null, authorBotId: "7", body, createdAt: "2026-11-22T10:00:00.000Z" });
/** A page of `count` messages, each kind in turn: a reply, a picture, a screenshot, a file, a chart and a voice memo. */
const page = (count) => Array.from({ length: count }, (_, at) => [
  () => card("text", { text: `Reply ${at}` }),
  () => card("pictures", { images: [{ path: `/files/chat/Pictures/p${at}.png`, title: `Picture ${at}`, caption: "Drawn" }] }),
  () => card("screenshots", { images: [{ name: `s${at}.png`, caption: "The page" }] }),
  () => card("files", { files: [{ path: `/files/chat/f${at}.pdf`, name: `f${at}.pdf`, size: 2048 }] }),
  () => card("chart", { path: `/files/chat/Charts/c${at}.png`, title: `Chart ${at}`, caption: "Sales" }),
  () => card("voice", { path: `/files/chat/Voice/v${at}.wav`, seconds: 4, waveform: [0.4, 0.6], transcript: "Done." })
][at % 6]());
/** `count` Vault cards, items 1 to `count`. */
const vaultCards = (count) => Array.from({ length: count }, (_, at) => card("vault_item", { itemId: String(at + 1), kind: "login", label: `Site ${at + 1}`, status: "shown" }));
/** The batched Vault read for items `from` to `to`. */
const vaultRead = (from, to) => `/api/w/rossi/vault?ids=${Array.from({ length: to - from + 1 }, (_, at) => from + at).join(",")}`;

/** What showing `messages` asked the server for: its requests, and the signed links asked for. */
async function asked(messages) {
  sent = [];
  signing.asked = [];
  const app = createSSRApp({ render: () => h(MercbotTimeline, { me: "1", chat: CHAT, messages }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  await renderToString(app);
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { requests: sent, links: signing.asked };
}

describe("a page of a chat's messages on the web", () => {
  it("sends the same requests for 120 messages of pictures, screenshots, files, charts and voice memos as for 6", async () => {
    // The person's blocks are read once for the page, whatever it shows (useBlocks.js).
    await asked(page(1));
    const few = await asked(page(6));
    const many = await asked(page(120));
    expect(many).toEqual(few);
    expect(few).toEqual({ requests: [], links: [] });
  });
});

describe("a page of a chat's messages with Vault cards", () => {
  it("asks for the items of 3 Vault cards in one request", async () => {
    const without = await asked(page(6));
    const withCards = await asked([...page(6), ...vaultCards(3)]);
    expect(withCards).toEqual({ requests: [...without.requests, vaultRead(1, 3)], links: without.links });
  });

  it("asks for the items of 60 Vault cards in two requests, 50 and 10", async () => {
    const without = await asked(page(120));
    const withCards = await asked([...page(120), ...vaultCards(60)]);
    expect(withCards).toEqual({ requests: [...without.requests, vaultRead(1, 50), vaultRead(51, 60)], links: without.links });
  });
});
