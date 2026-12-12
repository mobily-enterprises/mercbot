import { effectScope, nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

// Settings → Vault's list (D-17): it reads a page of the home's Vault at a time, of the tab chosen and matching what the
// person searched for once their typing pauses, and the next page when they ask for more; the server pages, searches and
// counts the tabs (accountService.js vault). Against a stand-in for the Vault's route that pages and searches as the
// server does; the clock is the test's.
const server = vi.hoisted(() => ({ items: [], calls: [], hold: null }));
vi.mock("../../src/components/mercbot/accountApi.js", () => ({
  accountApi: {
    vault: async (params = {}) => {
      server.calls.push(params);
      const hold = server.hold;
      server.hold = null;
      if (hold) await hold;
      const text = String(params.q || "").toLowerCase();
      const found = server.items
        .filter((item) => !params.kind || item.kind === params.kind)
        .filter((item) => !text || item.label.toLowerCase().includes(text))
        .filter((item) => !params.after || Number(item.id) < Number(params.after));
      const items = found.slice(0, 50);
      const next = found.length > 50 ? items.at(-1).id : null;
      if (params.after) return { items, next };
      const counts = { all: server.items.length, login: 0, card: 0, secret: 0, contact: 0 };
      for (const item of server.items) counts[item.kind] += 1;
      return { items, next, counts };
    }
  }
}));
const { SEARCH_PAUSE, useVaultList } = await import("../../src/components/mercbot/vaultList.js");

afterEach(() => vi.useRealTimers());

/** `count` logins, newest (the highest id) first, as the server keeps them. */
function serverWith(count) {
  server.items = Array.from({ length: count }, (_, index) => ({ id: String(count - index), kind: "login", label: `site-${count - index}.example`, data: {} }));
  server.calls = [];
}

/** The list as the Vault page uses it, opened; `close()` leaves the page. */
async function opened() {
  const scope = effectScope();
  const list = scope.run(() => useVaultList({ onFailure: (error) => { throw error; } }));
  await list.load();
  return Object.assign(list, { close: () => scope.stop() });
}

describe("the Vault's list", () => {
  it("reads the first page with the tabs' counts, and the next page when the person asks for more", async () => {
    serverWith(120);
    const list = await opened();
    expect(server.calls).toEqual([{}]);
    expect(list.items.value.length).toBe(50);
    expect(list.counts.value).toEqual({ all: 120, login: 120, card: 0, secret: 0, contact: 0 });
    expect(list.hasMore.value).toBe(true);
    await list.more();
    expect(server.calls.at(-1)).toEqual({ after: "71" });
    expect(list.items.value.length).toBe(100);
    expect(list.items.value.at(-1).label).toBe("site-21.example");
    await list.more();
    expect(list.items.value.length).toBe(120);
    expect(list.hasMore.value).toBe(false);
    expect(list.counts.value.all, "the counts stay the first page's").toBe(120);
  });

  it("sends the tab chosen and the words searched for, once typing pauses, and pages within them", async () => {
    vi.useFakeTimers();
    serverWith(300);
    const list = await opened();
    list.tab.value = "login";
    await nextTick();
    await vi.advanceTimersByTimeAsync(0);
    expect(server.calls.at(-1)).toEqual({ kind: "login" });
    server.calls = [];
    list.query.value = "site-1";
    await nextTick();
    await vi.advanceTimersByTimeAsync(SEARCH_PAUSE - 1);
    list.query.value = "site-2";
    await nextTick();
    await vi.advanceTimersByTimeAsync(SEARCH_PAUSE - 1);
    expect(server.calls, "nothing is sent while the person types").toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(server.calls).toEqual([{ kind: "login", q: "site-2" }]);
    expect(list.items.value.length).toBe(50);
    expect(list.items.value[0].label).toBe("site-299.example");
    await list.more();
    expect(server.calls.at(-1)).toEqual({ kind: "login", q: "site-2", after: "250" });
    // The search's next page: the logins 249 down to 200, the ones after 250 whose name has "site-2".
    expect(list.items.value.slice(50).map((item) => item.label)).toEqual(Array.from({ length: 50 }, (_, index) => `site-${249 - index}.example`));
    expect(list.hasMore.value, "site-29 down to site-20 and site-2 are still to come").toBe(true);
    // Back to every tab: its first page again.
    list.tab.value = "all";
    await nextTick();
    await vi.advanceTimersByTimeAsync(0);
    expect(server.calls.at(-1)).toEqual({ q: "site-2" });
  });

  it("keeps only the answer to what was asked last", async () => {
    vi.useFakeTimers();
    serverWith(60);
    const list = await opened();
    // The answer for the Logins tab comes after the person has already moved on to Cards.
    let answer;
    server.hold = new Promise((resolve) => {
      answer = resolve;
    });
    list.tab.value = "login";
    await nextTick();
    list.tab.value = "card";
    await nextTick();
    await vi.advanceTimersByTimeAsync(0);
    expect(server.calls.slice(-2)).toEqual([{ kind: "login" }, { kind: "card" }]);
    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(list.items.value).toEqual([]);
  });

  it("counts an item saved or deleted here in its tab, without reading the Vault again", async () => {
    serverWith(3);
    const list = await opened();
    list.added({ id: "4", kind: "card", label: "Visa •••• 4242", data: {} });
    expect(list.items.value[0].id).toBe("4");
    expect(list.counts.value).toEqual({ all: 4, login: 3, card: 1, secret: 0, contact: 0 });
    list.removed(list.items.value[1]);
    expect(list.items.value.map((item) => item.id)).toEqual(["4", "2", "1"]);
    expect(list.counts.value).toEqual({ all: 3, login: 2, card: 1, secret: 0, contact: 0 });
    expect(server.calls.length).toBe(1);
  });

  it("searches nothing once the page has closed while the person was typing", async () => {
    vi.useFakeTimers();
    serverWith(3);
    const list = await opened();
    list.query.value = "site";
    await nextTick();
    list.close();
    await vi.advanceTimersByTimeAsync(SEARCH_PAUSE);
    expect(server.calls).toEqual([{}]);
  });
});
