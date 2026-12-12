import assert from "node:assert/strict";
import test from "node:test";
import { createMeter, refusalOf } from "../../packages/account/src/server/meter.js";
import { standInDesktops } from "../../packages/computer/src/server/standInDesktops.js";

// The Test Preview's computers (MERCBOT_TEST_DESKTOPS=stand-in): only outside staging and production (D-87), and they
// do what a browser test asks of a chat's computer without starting anything.
test("stand-in computers are the Test Preview's only: never in staging or production, nor when not asked for", () => {
  assert.equal(standInDesktops({}), null);
  assert.equal(standInDesktops({ MERCBOT_TEST_DESKTOPS: "real" }), null);
  assert.equal(standInDesktops({ MERCBOT_TEST_DESKTOPS: "stand-in", APP_ENV: "staging" }), null);
  assert.equal(standInDesktops({ MERCBOT_TEST_DESKTOPS: "stand-in", APP_ENV: "production" }), null);
  const asleep = { state: "asleep", url: "", error: "" };
  const quiet = { changed: async () => {}, store: async () => "" };
  for (const APP_ENV of ["development", "test"]) {
    const make = standInDesktops({ MERCBOT_TEST_DESKTOPS: "stand-in", APP_ENV });
    assert.deepEqual(make?.(quiet).status("1"), asleep, `stand-in computers in ${APP_ENV}`);
  }
});

test("a stand-in computer wakes, browses with a real screenshot, records and sleeps, saying each change", async () => {
  const changes = [];
  const stored = [];
  const manager = standInDesktops({ MERCBOT_TEST_DESKTOPS: "stand-in", APP_ENV: "test" })({
    changed: async (computerId, status) => changes.push([computerId, status.state]),
    store: async (computerId, jpeg) => {
      stored.push(jpeg);
      return `/screens/${computerId}.jpg`;
    }
  });
  assert.deepEqual(manager.status("4"), { state: "asleep", url: "", error: "" });
  const page = await manager.browse("4", "https://example.org/");
  assert.deepEqual(page, {
    url: "https://example.org/", title: "A page", text: "", status: 200, screenshot: "/screens/4.jpg",
    tabs: [{ tab: 1, title: "A page", url: "https://example.org/", current: true }]
  }, "its tabs too, as the real computer's answer lists them (D-186)");
  assert.deepEqual(stored[0].subarray(0, 3), Buffer.from([0xff, 0xd8, 0xff]), "a JPEG, as a real screenshot is");
  assert.deepEqual(manager.status("4"), { state: "awake", url: "https://example.org/", error: "" });
  assert.equal(manager.screen("4"), null, "no live screen to watch");
  await manager.startRecording("4");
  assert.deepEqual(manager.stopRecording("4"), { seconds: 0, events: [] });
  assert.equal(manager.stopRecording("4"), null, "and nothing recorded once stopped");
  await manager.sleep("4");
  assert.deepEqual(changes, [["4", "awake"], ["4", "asleep"]]);
});

// D-281: the browser suite's refused step (tests/e2e/ask-card.spec.ts).
test("a stand-in step that needs the person's agreement is refused once a computer, asking whose step it is, then goes through", async () => {
  const manager = standInDesktops({ MERCBOT_TEST_DESKTOPS: "stand-in", APP_ENV: "test" })({ changed: async () => {}, store: async () => "" });
  const step = () => createMeter({ recorder: { open: async () => ({ id: "1" }), finish: async () => {} } })
    .track({ userId: "12" }, () => manager.act("4", "send the form that needs my agreement"));
  const refused = await step().then(() => null, (error) => error);
  assert.deepEqual([refusalOf(refused), await step()], [{
    message: "Agree to the test copy's terms first.",
    notice: "Agree to the test copy's terms first.",
    ask: { userId: "12", title: "Agree to the test copy's terms", body: "This test copy asks you to agree before that step goes through.", actionLabel: "Agree", code: "test_terms" }
  }, { success: true }]);
});

// D-282 in the Test Preview: the person in control's paste goes where the computer runs (computers.js `insert`, the
// manager's `paste`), so a stand-in computer takes it as a real one's browser does, put in while it's awake.
test("a paste into a stand-in computer goes in while it's awake, and not while it's asleep", async () => {
  const manager = standInDesktops({ MERCBOT_TEST_DESKTOPS: "stand-in", APP_ENV: "test" })({ changed: async () => {}, store: async () => "" });
  assert.deepEqual(await manager.paste("4", "Hello"), { inserted: false }, "asleep: nothing is put in");
  await manager.wake("4");
  assert.deepEqual(await manager.paste("4", "Hello"), { inserted: true });
});
