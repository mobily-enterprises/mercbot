import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { bareMount } from "./bareMount.js";
import { buttonNamed, rendered } from "./ssrRendered.js";

// The help centre's search reads every help page the first time something is typed. When a page can't be read (the
// connection dropped, or a new release replaced the files), the search says so instead of showing no results, and
// what's typed next reads the pages again; a page opened whose text can't be read says so, with Try again, which reads
// it again. One help page's file is a stand-in that fails to load while `help.fails`, and once it doesn't holds a word
// no other page has; the router is a stand-in.
const route = reactive({ params: { slug: "files" }, hash: "" });
const help = vi.hoisted(() => ({ fails: true }));
vi.mock("vue-router", async () => {
  const { h } = await import("vue");
  return { useRoute: () => route, useRouter: () => ({ push: () => {} }), RouterLink: { setup: (_props, { slots }) => () => h("a", slots.default?.()) } };
});
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/help${path}` }) }));
// Read each time the page's text is taken, so a read that failed and one after it that didn't are each the file's own.
vi.mock("../../help/security.md?raw", () => ({
  get default() {
    if (help.fails) throw new Error("Failed to fetch dynamically imported module");
    return "# Security\n\nYour key is a zebracrossing.";
  }
}));
const { default: HelpCentre } = await import("../../src/components/help/HelpCentre.vue");

beforeEach(() => {
  help.fails = true;
  vi.stubGlobal("window", { scrollTo: () => {}, location: { origin: "http://mercbot.test" } });
  vi.stubGlobal("document", { title: "", getElementById: () => null });
});
afterEach(() => {
  route.params = { slug: "files" };
});

describe("the help centre's search, when the pages can't be read", () => {
  it("says the help pages couldn't load, rather than finding nothing", async () => {
    const page = bareMount(HelpCentre);
    await vi.waitFor(() => expect(page.setup.raw).not.toBe(""));
    page.setup.query = "files";
    await vi.waitFor(() => expect(page.setup.searchFailed).toBe(true));
    expect([page.setup.everything, page.setup.results]).toEqual([null, []]);
    page.unmount();
  });

  it("reads the pages again when something more is typed, and finds what they hold", async () => {
    const page = bareMount(HelpCentre);
    page.setup.query = "zebra";
    await vi.waitFor(() => expect(page.setup.searchFailed).toBe(true));
    help.fails = false;
    page.setup.query = "zebracrossing";
    await vi.waitFor(() => expect(page.setup.everything).not.toBeNull());
    expect([page.setup.searchFailed, page.setup.results.map((entry) => entry.slug)]).toEqual([false, ["security"]]);
    page.unmount();
  });
});

describe("a help page whose text can't be read", () => {
  it("says the page couldn't load, with Try again, rather than an empty page under its title", async () => {
    route.params = { slug: "security" };
    const { html, text } = await rendered(HelpCentre, {}, async (setup) => {
      await vi.waitFor(() => expect(setup.pageFailed).toBe(true));
    });
    expect([text.includes("This help page couldn't load. Check the connection and try again."), Boolean(buttonNamed(html, "Try again"))])
      .toEqual([true, true]);
  });

  it("shows the page once Try again reads it", async () => {
    route.params = { slug: "security" };
    const page = bareMount(HelpCentre);
    await vi.waitFor(() => expect(page.setup.pageFailed).toBe(true));
    help.fails = false;
    await page.setup.readPage();
    expect([page.setup.pageFailed, page.setup.raw]).toEqual([false, "# Security\n\nYour key is a zebracrossing."]);
    page.unmount();
  });
});
