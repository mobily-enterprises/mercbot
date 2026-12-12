import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { startFakeVibe64 } from "../support/fakeVibe64.mjs";
import { moduleClock } from "../support/moduleClock.mjs";
import { publicFetch } from "../../packages/account/src/server/publicAddress.js";
import { atAddress, createConnector } from "../../packages/integrations/src/server/connector.js";

// An action on an app that hosts its own connection point (D-34, connector.js) that gets no answer: given up a minute
// after it was sent, as too slow, when the app showed the person no link meanwhile (vibe64Links.test.js has the call that
// did, which waits for the person instead). The minute passes on a clock the test moves; no database.
const VIBE64 = JSON.parse(readFileSync(new URL("../../plugins/vibe64/plugin.json", import.meta.url), "utf8"));
const ENV = Object.freeze({ APP_PUBLIC_URL: "http://localhost:4000" });

test("an action an app doesn't answer within a minute, with no link shown, is refused as too slow", async (context) => {
  const fake = await startFakeVibe64(context);
  const connector = createConnector({ connectorApps: null, env: ENV, sealed: (value) => value, opened: (value) => value, fetch: publicFetch(true), catalogue: [VIBE64] });
  const clock = moduleClock(context, "integrations/src/server/connector.js");
  // The account's way to the app (its Request pace): the session opens with the stand-in workspace, and the action
  // itself reaches an app that takes it and never answers, until Mercbot gives it up.
  let sent;
  const actionSent = new Promise((resolve) => { sent = resolve; });
  const neverAnswers = (_url, init) => {
    sent(JSON.parse(init.body).method);
    return new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true }));
  };
  const calling = connector.call(atAddress(VIBE64, fake.url), { token: fake.signedInKey(), fetch: neverAnswers }, "list_projects", {});
  let settled = false;
  calling.then(() => { settled = true; }, () => { settled = true; });
  assert.equal(await actionSent, "tools/call");
  await clock.advance(59_999);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false, "still waiting a moment before the minute");
  await clock.advance(1);
  await assert.rejects(calling, {
    statusCode: 502,
    code: "integrations_connector_slow",
    message: "Vibe64 took too long to answer.",
    params: { app: "Vibe64" }
  });
});
