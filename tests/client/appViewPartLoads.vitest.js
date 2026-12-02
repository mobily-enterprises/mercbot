import { h, provide } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";

// A shared view shown inside an app's screen (D-55) reads the view through its own routes. A view that isn't there (a
// 404) says it isn't available here; any other failure (the network, the server) says it couldn't load, with Try
// again, which reads it again. The view's route is a stand-in.
const server = vi.hoisted(() => ({ answers: [], reads: 0 }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    viewPart: async () => {
      server.reads += 1;
      const answer = server.answers.shift();
      if (answer instanceof Error) throw answer;
      return answer;
    }
  }
}));
vi.mock("../../src/components/apps/AppViewBody.vue", () => ({ default: { render: () => null } }));
const { default: AppViewPart } = await import("../../src/components/apps/AppViewPart.vue");
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const failure = (status) => Object.assign(new Error(`Request failed with status ${status}.`), { status });
const VIEW = { app: { slug: "trips", id: "3" }, screen: { kind: "list" }, tables: {}, style: "" };

/** The view's part on a screen; `part()` is its own refs. */
function mountPart() {
  let instance = null;
  const mounted = bareMount({
    setup() {
      provide(APP_SCREEN_KEY, { evaluate: (value) => value, screens: {}, slug: "home", version: 1, tables: {} });
      return () => h(AppViewPart, { node: { view: "trips-list" }, path: "/apps/home", ref: (found) => { if (found) instance = found.$; } });
    }
  });
  return { part: () => instance.setupState, unmount: mounted.unmount };
}

beforeEach(() => {
  server.answers = [];
  server.reads = 0;
});

describe("a shared view inside an app's screen", () => {
  it("says it isn't available here when the view isn't there", async () => {
    server.answers = [failure(404)];
    const view = mountPart();
    await settle();
    expect([view.part().problem, view.part().retryable]).toEqual(["This view isn't available here.", false]);
    view.unmount();
  });

  it("says it couldn't load when the read failed otherwise, and shows the view after Try again", async () => {
    server.answers = [new TypeError("Failed to fetch"), VIEW];
    const view = mountPart();
    await settle();
    expect([view.part().problem, view.part().retryable]).toEqual(["This view couldn't load.", true]);
    await view.part().load();
    expect([server.reads, view.part().problem, view.part().source?.slug]).toEqual([2, "", "trips"]);
    view.unmount();
  });
});
