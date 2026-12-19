import { describe, expect, it } from "vitest";
import { reportBrowserFailures } from "../../src/components/mercbot/browserFailures.js";

// A page's own uncaught errors go to the server (D-312): each distinct message once, 10 at most a page load, with only the
// page's path; a send that fails is dropped.

/** A page: its window (a stand-in with its path), the Vue app, and what was sent. */
function page({ send } = {}) {
  const target = new EventTarget();
  target.location = { pathname: "/w/home/chat" };
  const app = { config: {} };
  const sent = [];
  reportBrowserFailures(app, target, send || (async (failure) => sent.push(failure)));
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
  const fail = (error) => target.dispatchEvent(Object.assign(new Event("error"), { error }));
  return { target, app, sent, settled, fail };
}

describe("a page's own failures", () => {
  it("send a script error with its message, stack and the page's path", async () => {
    const { sent, settled, fail } = page();
    const error = new TypeError("Cannot read properties of undefined (reading 'name')");
    fail(error);
    await settled();
    expect(sent).toEqual([{ message: "Cannot read properties of undefined (reading 'name')", stack: error.stack, page: "/w/home/chat" }]);
  });

  // The browser hides another site's script error behind these bare words, with no error, stack or file: nothing to look into.
  it("send nothing for another site's script error, which the browser leaves as a bare \"Script error.\"", async () => {
    const { target, sent, settled } = page();
    target.dispatchEvent(Object.assign(new Event("error"), { error: null, message: "Script error." }));
    await settled();
    expect(sent).toEqual([]);
  });

  it("send a promise nobody caught", async () => {
    const { target, sent, settled } = page();
    target.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: new Error("The save never answered.") }));
    await settled();
    expect(sent.map((failure) => failure.message)).toEqual(["The save never answered."]);
  });

  it("send a screen's crash from Vue, which the app's earlier handler still gets", async () => {
    const handled = [];
    const target = new EventTarget();
    target.location = { pathname: "/w/home/apps" };
    const app = { config: { errorHandler: (error, _instance, info) => handled.push([error.message, info]) } };
    const sent = [];
    reportBrowserFailures(app, target, async (failure) => sent.push(failure));
    app.config.errorHandler(new Error("The tile has no app."), null, "render function");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([sent.map((failure) => [failure.message, failure.page]), handled]).toEqual([
      [["The tile has no app.", "/w/home/apps"]],
      [["The tile has no app.", "render function"]]
    ]);
  });

  it("send each distinct message once, and 10 at most a page load", async () => {
    const { sent, settled, fail } = page();
    fail(new Error("Same one."));
    fail(new Error("Same one."));
    for (let index = 0; index < 12; index += 1) fail(new Error(`Failure ${index}.`));
    await settled();
    expect([sent.length, sent[0].message, sent.at(-1).message]).toEqual([10, "Same one.", "Failure 8."]);
  });

  it("drop a send that fails, leaving nothing uncaught", async () => {
    const { sent, settled, fail } = page({ send: async () => { throw new Error("Not signed in."); } });
    fail(new Error("Broken."));
    await settled();
    expect(sent).toEqual([]);
  });
});
