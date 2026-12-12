import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { nextTurn } from "./settle.js";

// A shared view shown inside an app's screen (D-55) reads the view through its own routes. A view that isn't there (a
// 404) says it isn't available here; any other failure (the network, the server) says it couldn't load, with Try
// again, which reads it again. The view's route is a stand-in.
const server = vi.hoisted(() => ({ answers: [], reads: 0 }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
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
const failure = (status) => Object.assign(new Error(`Request failed with status ${status}.`), { status });
const VIEW = { app: { slug: "trips", id: "3" }, screen: { kind: "list" }, tables: {}, style: "" };

/** The view's part on a screen; `part()` is its own refs. */
function mountPart() {
  const mounted = bareMountChild(AppViewPart, () => ({ node: { view: "trips-list" }, path: "/apps/home" }), {
    [APP_SCREEN_KEY]: { evaluate: (value) => value, screens: {}, slug: "home", version: 1, tables: {} }
  });
  return { part: mounted.state, unmount: mounted.unmount };
}

beforeEach(() => {
  server.answers = [];
  server.reads = 0;
});

describe("a shared view inside an app's screen", () => {
  it("says it isn't available here when the view isn't there", async () => {
    server.answers = [failure(404)];
    const view = mountPart();
    await nextTurn();
    expect([view.part().problem, view.part().retryable]).toEqual(["This view isn't available here.", false]);
    view.unmount();
  });

  it("says it couldn't load when the read failed otherwise, and shows the view after Try again", async () => {
    server.answers = [new TypeError("Failed to fetch"), VIEW];
    const view = mountPart();
    await nextTurn();
    expect([view.part().problem, view.part().retryable]).toEqual(["This view couldn't load.", true]);
    await view.part().load();
    expect([server.reads, view.part().problem, view.part().source?.slug]).toEqual([2, "", "trips"]);
    view.unmount();
  });
});

// A refusal (its home's view private to it, a view retired) is said in the server's words (D-220), with Try again.
describe("a shared view the server refuses", () => {
  it("says why in the server's words", async () => {
    server.answers = [Object.assign(new Error("That view is no longer shared with this home."), { status: 403 })];
    const view = mountPart();
    await nextTurn();
    expect([view.part().problem, view.part().retryable]).toEqual(["That view is no longer shared with this home.", true]);
    view.unmount();
  });
});
