import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { bareMount } from "./bareMount.js";
import { buttonNamed, rendered } from "./ssrRendered.js";

// Copy for AI on a help page (/help): it copies the page's own Markdown with where it came from, and its button says
// Copied, then Copy for AI again 2 seconds later (on the test's clock). The browser refusing is helpCentre.vitest.js's.
// The pages are Mercbot's own help/ files; the router and the clipboard are stand-ins.
const route = reactive({ params: { slug: "files" }, hash: "" });
vi.mock("vue-router", async () => {
  const { RouterLinkAnchor } = await import("./routerLinkAnchor.js");
  return {
    useRoute: () => route,
    useRouter: () => ({ push() {} }),
    RouterLink: RouterLinkAnchor
  };
});
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/help${path}` }) }));
const { default: HelpCentre } = await import("../../src/components/help/HelpCentre.vue");

const FILES = readFileSync(new URL("../../help/files.md", import.meta.url), "utf8");

afterEach(() => {
  vi.useRealTimers();
});

/** What was copied and the help centre's HTML once Copy for AI was pressed on Files, after `then`. */
async function copied(then = () => {}) {
  const clipboard = [];
  vi.stubGlobal("window", { scrollTo: () => {}, location: { origin: "http://mercbot.test" } });
  vi.stubGlobal("document", { title: "", getElementById: () => null });
  vi.stubGlobal("navigator", { clipboard: { writeText: async (text) => { clipboard.push(text); } } });
  const { html } = await rendered(HelpCentre, {}, async (setup) => {
    await vi.waitFor(() => expect(setup.raw).not.toBe(""));
    vi.useFakeTimers();
    await setup.copyForAi();
    await then(setup);
  });
  return { clipboard, html };
}

describe("Copy for AI", () => {
  it("copies the page's own Markdown, then where it came from", async () => {
    const { clipboard } = await copied();
    expect(clipboard).toEqual([`${FILES}\n\nSource: http://mercbot.test/help/files\n`]);
  });

  it("says Copied on its button until 2 seconds have passed", async () => {
    const { html } = await copied(() => vi.advanceTimersByTime(1999));
    expect([buttonNamed(html, "Copied") !== null, buttonNamed(html, "Copy for AI")]).toEqual([true, null]);
  });

  it("offers Copy for AI again 2 seconds after it copied", async () => {
    const { html } = await copied(() => vi.advanceTimersByTime(2000));
    expect([buttonNamed(html, "Copy for AI") !== null, buttonNamed(html, "Copied")]).toEqual([true, null]);
  });

  it("pressed again, says Copied for 2 seconds from the second press", async () => {
    const { html } = await copied(async (setup) => {
      vi.advanceTimersByTime(1000);
      await setup.copyForAi();
      vi.advanceTimersByTime(1500);
    });
    expect([buttonNamed(html, "Copied") !== null, buttonNamed(html, "Copy for AI")]).toEqual([true, null]);
  });

  it("leaves no timer behind when the help centre closes within the 2 seconds", async () => {
    vi.stubGlobal("window", { scrollTo: () => {}, location: { origin: "http://mercbot.test" } });
    vi.stubGlobal("document", { title: "", getElementById: () => null });
    vi.stubGlobal("navigator", { clipboard: { writeText: async () => {} } });
    const page = bareMount(HelpCentre);
    await vi.waitFor(() => expect(page.setup.raw).not.toBe(""));
    vi.useFakeTimers();
    await page.setup.copyForAi();
    page.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
