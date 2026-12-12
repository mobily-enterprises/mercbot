import { describe, expect, it, vi } from "vitest";
import { h, reactive } from "vue";
import { rendered, wordsIn } from "./ssrRendered.js";

// The tools a copy built on Mercbot adds beside a help page's own (extensions.js helpPageTools): each is drawn after Copy
// for AI and Plain text, given the page ({ slug, title, group }). Mercbot's own list is empty; here it holds a stand-in
// tool that keeps the page it was given. The pages are Mercbot's own help/ files; the router is a stand-in.
const given = vi.hoisted(() => []);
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
vi.mock("../../src/components/mercbot/extensions.js", async (original) => ({
  default: {
    ...(await original()).default,
    helpPageTools: [{
      component: {
        props: { page: { type: Object, required: true } },
        setup(props) {
          given.push(props.page);
          return () => h("button", { type: "button" }, "Ask the team");
        }
      }
    }]
  }
}));
const { default: HelpCentre } = await import("../../src/components/help/HelpCentre.vue");

describe("a tool a copy adds beside a help page", () => {
  it("is drawn after the page's own tools, given the page", async () => {
    vi.stubGlobal("window", { scrollTo: () => {}, location: { origin: "http://mercbot.test" } });
    vi.stubGlobal("document", { title: "", getElementById: () => null });
    const { html } = await rendered(HelpCentre, {}, async (setup) => {
      await vi.waitFor(() => expect(setup.raw).not.toBe(""));
    });
    expect([wordsIn(html, /class="mb-help__tools"/u), given]).toEqual([
      ["Copy for AI Plain text Ask the team"],
      [{ slug: "files", title: "Files, documents and pictures", words: 2400, group: "Everyday use" }]
    ]);
  });
});
