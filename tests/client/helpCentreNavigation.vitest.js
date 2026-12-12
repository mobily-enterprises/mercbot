import { afterEach, describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { bareMount } from "./bareMount.js";

// Moving in and out of the help centre (/help): a link to another help page in a page's text stays in the help centre
// (the router, no reload), where a link elsewhere is left to the browser; and leaving the help centre gives the tab back
// the title it had. The pages are Mercbot's own help/ files; the router is a stand-in.
const route = reactive({ params: { slug: "files" }, hash: "" });
const pushed = vi.hoisted(() => []);
vi.mock("vue-router", () => ({ useRoute: () => route, useRouter: () => ({ push: (to) => pushed.push(to) }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/help${path}` }) }));
const { default: HelpCentre } = await import("../../src/components/help/HelpCentre.vue");

afterEach(() => {
  pushed.length = 0;
});

/** The help centre on Files, once its text has come, its tab's title `title` before it opened. */
async function opened(title = "") {
  vi.stubGlobal("window", { scrollTo: () => {}, location: { origin: "http://mercbot.test" } });
  vi.stubGlobal("document", { title, getElementById: () => null });
  const page = bareMount(HelpCentre);
  await vi.waitFor(() => expect(page.setup.raw).not.toBe(""));
  return page;
}
/** A click in a page's text on a link to `href`, counting its preventDefault. */
function clickOn(href) {
  const link = { getAttribute: (name) => (name === "href" ? href : null) };
  const event = { target: { closest: (selectors) => (selectors === "a" ? link : null) }, prevented: 0 };
  event.preventDefault = () => { event.prevented += 1; };
  return event;
}

describe("a link in a help page's text", () => {
  it("opens another help page in the help centre, without reloading", async () => {
    const page = await opened();
    const click = clickOn("/help/faq");
    page.setup.follow(click);
    expect([pushed, click.prevented]).toEqual([["/help/faq"], 1]);
    page.unmount();
  });

  it("leaves a link elsewhere to the browser", async () => {
    const page = await opened();
    const click = clickOn("https://support.google.com/drive");
    page.setup.follow(click);
    expect([pushed, click.prevented]).toEqual([[], 0]);
    page.unmount();
  });
});

describe("the tab's title", () => {
  it("is the page's while it's open, and what it was once the help centre closes", async () => {
    const page = await opened("Mercbot");
    const open = document.title;
    page.unmount();
    expect([open, document.title]).toEqual(["Files, documents and pictures · Mercbot help", "Mercbot"]);
  });
});
