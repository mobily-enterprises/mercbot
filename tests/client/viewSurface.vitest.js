import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A view on its card or in its viewer (D-55): one that isn't there any more (404: retired, D-62) says so; one whose read
// failed (the server, the connection) says it couldn't load, with Try again, never that it was retired. The view's
// route is a stand-in answering what the test says.
const calls = vi.hoisted(() => ({ answers: [] }));
vi.mock("../../src/components/apps/AppTheme.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/AppViewBody.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: { get: async () => calls.answers.shift()() }
}));

const { default: ViewSurface } = await import("../../src/components/apps/ViewSurface.vue");
const settle = async () => {
  for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
};
const failing = (status) => () => Promise.reject(Object.assign(new Error("No"), { status }));
const VIEW = { app: { id: "v1", slug: "deals", name: "Deals" }, version: { id: "1" }, definition: { screens: { main: { content: [] } } }, tables: [] };

describe("a view's surface whose read didn't answer", () => {
  it("says a view that isn't there was retired", async () => {
    calls.answers = [failing(404)];
    const heard = [];
    const surface = bareMount(ViewSurface, { slug: "deals", onMissing: () => heard.push("missing") });
    await settle();
    expect(heard).toEqual(["missing"]);
    surface.unmount();
  });

  it("says a read that failed couldn't load, and shows the view once Try again reads it", async () => {
    calls.answers = [failing(500), async () => VIEW];
    const heard = [];
    const surface = bareMount(ViewSurface, { slug: "deals", onMissing: () => heard.push("missing"), onLoaded: () => heard.push("loaded") });
    await settle();
    expect(heard).toEqual([]);
    expect(surface.setup.failed).toBe(true);
    await surface.setup.load();
    expect(surface.setup.failed).toBe(false);
    expect(heard).toEqual(["loaded"]);
    surface.unmount();
  });
});
