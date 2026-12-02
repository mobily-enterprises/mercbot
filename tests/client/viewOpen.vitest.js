import { readFileSync } from "node:fs";
import { parse } from "@vue/compiler-sfc";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A view's Open (D-202) puts it on its own screen, its icon in the bar. In the full-screen viewer (a chat's card, the
// Library, search) the viewer closes as it opens, so the view isn't left under it.
const opens = vi.hoisted(() => []);
vi.mock("vue-router", () => ({ useRoute: () => ({ params: { workspaceSlug: "home" }, query: {} }), useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => (app) => opens.push(["opened", app.slug]) }));
const { default: ViewActions } = await import("../../src/components/apps/ViewActions.vue");

describe("a view's Open", () => {
  it("opens the view in the bar, then says it has", () => {
    const actions = bareMount(ViewActions, { loaded: { app: { slug: "weekly", name: "Weekly" }, bot: null }, onOpened: () => opens.push(["told"]) });
    actions.setup.open();
    expect(opens).toEqual([["opened", "weekly"], ["told"]]);
    actions.unmount();
  });

  it("in the viewer, closes the viewer", () => {
    const source = readFileSync(new URL("../../src/components/apps/MercbotViewViewer.vue", import.meta.url), "utf8");
    const find = (node) => (node.tag === "ViewActions" ? node : (node.children || []).map(find).find(Boolean));
    const actions = find(parse(source).descriptor.template.ast);
    const opened = actions.props.find((prop) => prop.name === "on" && prop.arg?.content === "opened");
    expect(opened?.exp.content).toBe("emit('close')");
  });
});
