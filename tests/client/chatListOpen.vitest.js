import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { rendered } from "./ssrRendered.js";

// What a home's page asks the chat routes as it opens (src/pages/w/[workspaceSlug]/index.vue), counted for a person in
// 5 chats, in 300 with 200 of them archived, and in 250 in use with 200 archived: archived chats are counted and never
// read, however many there are; the chats in use are read a page of 100 at a time (as the server answers), so the
// requests before the shell follow the chats in use alone. The route is a stand-in that pages the person's chats as
// the server does, and records each request; the shell is a stand-in that keeps what it's given.
const world = vi.hoisted(() => ({ requests: [], live: [], archived: [], shell: null }));
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    async request(url) {
      world.requests.push(url);
      const address = new URL(url, "http://localhost");
      const query = address.searchParams;
      const only = query.get("archived") === "only";
      // As the server did before archived chats were apart: ?archived=1 listed them beside the others.
      const ids = only ? world.archived : query.get("archived") === "1" ? [...world.live, ...world.archived] : world.live;
      const from = query.get("after") ? ids.indexOf(query.get("after")) + 1 : 0;
      const shown = ids.slice(from, from + 100);
      return {
        chats: shown.map((id) => ({ id, kind: "public", title: `Chat ${id}`, archivedAt: world.archived.includes(id) ? "2026-12-01T10:00:00.000Z" : null })),
        sections: [],
        next: from + 100 < ids.length ? shown.at(-1) : null,
        ...(from ? {} : { archivedCount: world.archived.length })
      };
    }
  })
}));
vi.mock("@/components/mercbot/MercbotShell.vue", () => ({
  default: { props: ["initialChats", "initialSections", "initialArchivedCount"], setup(props) { world.shell = props; return () => null; } }
}));
vi.mock("@/components/mercbot/MercbotIntro.vue", () => ({ default: { render: () => null } }));
vi.mock("@/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));
vi.mock("@/components/mercbot/extensions.js", () => ({ default: {} }));
vi.mock("@/components/mercbot/shellChat.js", () => ({ beforeShell: async () => {}, showsIntroSlides: () => false }));
vi.mock("@/components/mercbot/homesApi.js", () => ({ useHomes: () => ({ load: async () => [] }) }));
// Taking the person's time zone where none was chosen asks the apps' and the account's routes, not the chats' (D-140).
vi.mock("@/components/mercbot/browserTimeZone.js", () => ({ takeBrowserTimeZone: async () => {} }));
const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { default: HomePage } = await import("../../src/pages/w/[workspaceSlug]/index.vue");

/** The page opened for a person in `live` chats in use and `archived` archived ones: the requests until the shell shows. */
async function opened(live, archived) {
  world.live = Array.from({ length: live }, (_, at) => String(1000 - at));
  world.archived = Array.from({ length: archived }, (_, at) => String(500 - at));
  world.requests = [];
  world.shell = null;
  setCurrentHome("rossi");
  const page = bareMount(HomePage);
  await vi.waitFor(() => expect(page.setup.phase).toBe("shell"));
  const answer = { requests: world.requests, chats: page.setup.chats.length, archivedCount: page.setup.archivedCount };
  page.unmount();
  return answer;
}

describe("a home's page as it opens", () => {
  it("counts archived chats and never reads them, for 5 chats as for 300 with 200 archived", async () => {
    const few = await opened(3, 2);
    const many = await opened(100, 200);
    expect(few).toEqual({ requests: ["/api/w/rossi/chats?hidden=1"], chats: 3, archivedCount: 2 });
    expect(many).toEqual({ requests: ["/api/w/rossi/chats?hidden=1"], chats: 100, archivedCount: 200 });
  });

  it("reads the chats in use a page of 100 at a time, the archived ones still never read", async () => {
    expect(await opened(250, 200)).toEqual({
      requests: ["/api/w/rossi/chats?hidden=1", "/api/w/rossi/chats?hidden=1&after=901", "/api/w/rossi/chats?hidden=1&after=801"],
      chats: 250,
      archivedCount: 200
    });
  });
});

// Before the shell, while the chats load, the page wears the shell's own loading look (MercbotShellLoading.vue), as the
// start page and the home's gate do before it, so nothing jumps; a list that couldn't load says so on that look, with
// Try again, and no longer tells a screen reader it's loading.
describe("a home's page before the shell", () => {
  async function drawn(failed) {
    const { html } = await rendered(HomePage, {}, (setup) => {
      if (failed) setup.loadFailed = "Your chats didn't load.";
    });
    return html;
  }

  it("shows the shell's loading look and tells a screen reader it's loading the chats", async () => {
    expect(await drawn(false)).toBe('<div class="mb-shell-loading" role="status" aria-busy="true"><div class="mb-shell-loading__sidebar"></div><span class="d-sr-only">Loading your chats…</span></div>');
  });

  it("says the chats didn't load on the same look, with Try again, and nothing about loading", async () => {
    const html = await drawn(true);
    expect(html).toMatch(/^<div class="mb-shell-loading"><div class="mb-shell-loading__sidebar"><\/div><div class="mb-shell-loading__problem" role="alert"><p>Your chats didn't load\.<\/p><button [^>]*>[\s\S]*Try again[\s\S]*<\/button><\/div><\/div>$/u);
  });
});
