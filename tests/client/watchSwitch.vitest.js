import { afterEach, describe, expect, it, vi } from "vitest";
import { PLACE_ALERT, buttonNamed, rendered } from "./ssrRendered.js";
import { promiseSteps } from "./settle.js";

// A bot's watches on its card (Apps): anyone who can open a watch's chat pauses it, and only whoever set it up resumes
// it, as it runs as them (canResume; the server answers 403 apps_watch_resume_forbidden to anyone else). The apps
// routes are stand-ins; the section reads them before it renders, as a browser shows them a moment after it opens.
vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal();
  const onMounted = (hook) => (vue.getCurrentInstance()?.type.__name === "MercbotAppsSection" ? vue.onServerPrefetch(hook) : vue.onMounted(hook));
  return { ...vue, onMounted };
});
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
const watch = (id, name, extra) => ({ id, name, on: "create", table: "Orders", condition: null, enabled: true, canResume: false, ...extra });
// Watches a test adds to the bot's list, for as long as it runs.
const added = vi.hoisted(() => ({ watches: [], setWatch: null, removeWatch: null, down: false }));
const refusal = vi.hoisted(() => Object.assign(new Error("Only whoever set this watch up can resume it."), { status: 403 }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.data?.error || fallback,
  appsApi: {
    builder: async () => ({ builder: null, canManage: false }),
    setWatch: async (id, enabled) => {
      if (added.setWatch) return added.setWatch(id, enabled);
      throw refusal;
    },
    removeWatch: async (id) => {
      if (added.removeWatch) return added.removeWatch(id);
      throw refusal;
    },
    watches: async () => {
      if (added.down) throw Object.assign(new Error("Request failed with status 503."), { status: 503 });
      return { watches: [
        watch("1", "New orders", {}),
        watch("2", "Big orders", { enabled: false }),
        watch("3", "Late orders", { enabled: false, canResume: true }),
        ...added.watches
      ] };
    }
  }
}));
const { default: MercbotAppsSection } = await import("../../src/components/apps/MercbotAppsSection.vue");
const CHEF = { id: "7", name: "Chef" };

// What a test added goes once it ends, however it ended.
afterEach(() => {
  Object.assign(added, { watches: [], setWatch: null, removeWatch: null, down: false });
});

describe("a bot's watches", () => {
  it("can be paused by anyone, and resumed only by whoever set it up", async () => {
    const { html } = await rendered(MercbotAppsSection, { bot: CHEF });
    // The shared switch (docs/ui-style.md, section 6): a button with role="switch", held with aria-disabled.
    const switches = [...html.matchAll(/<button[^>]*role="switch"[^>]*>/gu)].map(([input]) => `${/aria-label="([^"]*)"/u.exec(input)?.[1]}${/aria-disabled="true"/u.test(input) ? ", held" : ""}`);
    expect(switches).toEqual(["Pause New orders", "Resume Big orders, held", "Resume Late orders"]);
  });

  it("says why Mercbot paused one by itself, under its name", async () => {
    added.watches = [watch("4", "Old orders", { enabled: false, canResume: true, pauseReason: "bot_archived", pausedWhy: "Mercbot paused it: its bot was archived." })];
    const { html } = await rendered(MercbotAppsSection, { bot: CHEF });
    const why = [...html.matchAll(/data-watch="([^"]*)"[\s\S]*?(?=data-watch=|$)/gu)].map(([row, name]) => [name, /data-paused-why[^>]*>([^<]*)</u.exec(row)?.[1] ?? null]);
    expect(why).toEqual([["New orders", null], ["Big orders", null], ["Late orders", null], ["Old orders", "Mercbot paused it: its bot was archived."]]);
  });

  it("no longer says why Mercbot paused one once it's switched, by its maker", async () => {
    added.setWatch = async (id, enabled) => ({ id, enabled });
    const old = watch("4", "Old orders", { enabled: false, canResume: true, pauseReason: "bot_archived", pausedWhy: "Mercbot paused it: its bot was archived." });
    await rendered(MercbotAppsSection, { bot: CHEF }, async (section) => {
      await section.toggle(old);
      await section.toggle(old);
    });
    expect([old.enabled, old.pausedWhy]).toEqual([false, null]);
  });

  it("passes a refused pause or remove on to the card, keeping the watch as it was", async () => {
    const failures = [];
    const unhandled = [];
    const kept = watch("1", "New orders", {});
    const { html } = await rendered(MercbotAppsSection, { bot: CHEF, onFailure: (error) => failures.push(error) }, async (section) => {
      await section.toggle(kept).catch((error) => unhandled.push(error));
      await section.remove(kept).catch((error) => unhandled.push(error));
    });
    expect(unhandled, "nothing is left unhandled").toEqual([]);
    expect(failures).toEqual([refusal, refusal]);
    expect(kept.enabled).toBe(true);
    expect(html).toContain("aria-label=\"Pause New orders\"");
  });
  it("that couldn't be read say so in place, with Try again, rather than the bot seeming to have none", async () => {
    added.down = true;
    const { html, text } = await rendered(MercbotAppsSection, { bot: CHEF });
    expect([PLACE_ALERT.test(html), text, buttonNamed(html, "Try again") !== null]).toEqual([true, "Watches The watches couldn't load. Try again", true]);
  });

  it("asks before removing a watch, naming it and that it can't come back, and removes it only once confirmed", async () => {
    const removed = [];
    added.removeWatch = async (id) => removed.push(id);
    const seen = [];
    await rendered(MercbotAppsSection, { bot: CHEF }, async (state) => {
      // The section reads its watches beside this, as it renders: its read's answer is in once the promises have run.
      await promiseSteps();
      seen.push(state.watches.map((entry) => entry.name));
      state.askRemove(state.watches[0]);
      seen.push([...removed], state.question);
      await state.confirmRemove();
      seen.push([...removed], state.watches.map((entry) => entry.name));
    });
    expect(seen).toEqual([
      ["New orders", "Big orders", "Late orders"],
      [],
      { title: "Remove the watch New orders?", text: "Chef stops watching for good: this can't be undone. Its records stay. To stop it for a while, pause it instead." },
      ["1"],
      ["Big orders", "Late orders"]
    ]);
  });
});
