import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { buttonNamed, rendered } from "./ssrRendered.js";

// An old Markdown page (D-74) while it loads and when it can't be shown: lines in the shape of a document until its
// text comes; the server's own sentence when it refused with one; otherwise a plain sentence, never the browser's or a
// parser's words ("Failed to fetch", "Unexpected token '<'") when nothing or a gateway's page answered.
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report() {} }) }));
vi.mock("../../src/components/mercbot/filesApi.js", () => ({ previewUrl: () => "/preview", checkPageItem: async () => ({}) }));
const { default: MercbotMarkdownPage } = await import("../../src/components/mercbot/MercbotMarkdownPage.vue");
/** The skeleton's bones, in order, each named by its type (Vuetify's v-skeleton-loader__<type>). */
const bones = (html) => [...html.matchAll(/v-skeleton-loader__bone v-skeleton-loader__([\w-]+)/gu)].map(([, type]) => type);

const PROPS = { botId: "1", path: "/files/bot/Pages/list.md" };

/** What the page says once the stand-in `fetch` answered. */
async function said(fetchStandIn) {
  vi.stubGlobal("fetch", fetchStandIn);
  const page = bareMount(MercbotMarkdownPage, PROPS);
  await vi.waitFor(() => expect(page.setup.problem).not.toBe(""));
  const { problem } = page.setup;
  page.unmount();
  return problem;
}

describe("an old Markdown page that can't be shown", () => {
  it("says the server's own sentence when it refused with one", async () => {
    expect(await said(async () => ({ ok: false, status: 404, json: async () => ({ error: "That page isn't there any more." }) })))
      .toBe("That page isn't there any more.");
  });

  it("says a plain sentence when a gateway's page answered instead", async () => {
    expect(await said(async () => ({ ok: false, status: 502, json: async () => { throw new SyntaxError("Unexpected token '<', \"<html>\" is not valid JSON"); } })))
      .toBe("This page can't be shown right now. Something went wrong on Mercbot's side. Try again.");
  });

  it("says a plain sentence when nothing answered", async () => {
    expect(await said(async () => { throw new TypeError("Failed to fetch"); })).toBe("This page can't be shown right now. Couldn't reach Mercbot. Check your connection and try again.");
  });

  it("says a plain sentence when the server failed out of sight, never its bare failure", async () => {
    expect(await said(async () => ({ ok: false, status: 500, json: async () => ({ error: "Internal server error.", code: "internal_server_error" }) })))
      .toBe("This page can't be shown right now. Something went wrong on Mercbot's side. Try again.");
  });

  it("names the answer's reference when the server failed out of sight with one", async () => {
    expect(await said(async () => ({ ok: false, status: 500, json: async () => ({ error: "Internal server error.", code: "internal_server_error", details: { ref: "A7K2" } }) })))
      .toBe("This page can't be shown right now. Something went wrong on Mercbot's side. Try again, and if it keeps happening, mention Ref A7K2.");
  });
});

// Quality pass: a page that couldn't be read for now offers Try again, which reads it again; a refusal doesn't.
describe("an old Markdown page that couldn't be read for now", () => {
  it("offers Try again when nothing answered, and none when the server refused it", async () => {
    const offered = [];
    for (const answer of [async () => { throw new TypeError("Failed to fetch"); }, async () => ({ ok: false, status: 404, json: async () => ({ error: "That page isn't there any more." }) })]) {
      vi.stubGlobal("fetch", answer);
      const { html } = await rendered(MercbotMarkdownPage, PROPS, (setup) => setup.load());
      offered.push(Boolean(buttonNamed(html, "Try again")));
    }
    expect(offered).toEqual([true, false]);
  });

  it("reads the page again on Try again, and shows it in place of the problem", async () => {
    vi.stubGlobal("fetch", async () => { throw new TypeError("Failed to fetch"); });
    const page = bareMount(MercbotMarkdownPage, PROPS);
    await vi.waitFor(() => expect(page.setup.problem).not.toBe(""));
    vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, json: async () => ({ text: "Shopping" }) }));
    await page.setup.load();
    expect([page.setup.problem, page.setup.html]).toEqual(["", "<p>Shopping</p>\n"]);
    page.unmount();
  });
});

describe("an old Markdown page while its text is on its way", () => {
  it("shows lines in the shape of a document, said to be loading", async () => {
    const { html } = await rendered(MercbotMarkdownPage, PROPS);
    expect(html).toMatch(/<div class="mb-md-page__loading"[^>]* aria-busy="true" aria-label="Loading the page"[^>]*>/u);
    expect(bones(html)).toEqual(["heading", "paragraph", "text", "text", "text", "paragraph", "text", "text", "text"]);
  });
});
