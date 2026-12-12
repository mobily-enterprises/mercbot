import os from "node:os";
import { SINGLE_USER_EMAIL } from "../../packages/account/src/server/thisCopy.js";
import { firstHomeName } from "../../packages/homes/src/server/firstHomeName.js";
import { loadKey } from "../../packages/single-user/src/server/key.js";
import { browser } from "./browser.mjs";

const JSON_API = "application/vnd.api+json";

// What a copy built on Mercbot adds to its Test Previews and the browser suite's fixtures (fixtures.mjs): the settings
// it needs and the stand-ins for the outside services it reaches, the person whose home the fixtures fill, and what it
// adds to that home. Mercbot itself adds nothing and has one person; a copy puts its own file in place of this one in
// its test support.

/**
 * A worker's own settings and stand-ins. The browser suite's prepare module (browserTestServers.mjs) calls it once for
 * each worker, in JSKIT's launcher process, after it has started Mercbot's own stand-ins and before it makes the
 * fixtures: `await testPreviewExtensions({ worker, baseUrl, env })`, with the worker's index, its server's address and
 * the environment prepared for it so far (its database, data folder, Mercbot's stand-ins, APP_PUBLIC_URL). A stand-in it
 * starts serves from that process until the run ends. What it answers goes on top of that environment, for the worker's
 * server, the fixtures (worker 0's) and the worker's specs.
 * @returns {Promise<Record<string, string>>}
 */
export async function testPreviewExtensions() {
  return {};
}

/**
 * Makes the person whose home the fixtures fill, with their first home, on the test database, and answers their
 * email. Mercbot's one person is made by its first start and signed in when they first open it with its key, as
 * `mercbot open` does; they make their first home on Mercbot's first screen (D-295), here at the address "you" (the
 * browser suite's HOME, /w/you), called after them as Mercbot suggests.
 * @returns {Promise<string>}
 */
export async function testPreviewOwner() {
  // Loaded only here: the prepare module imports this file in JSKIT's launcher, which runs no server.
  const { startServer } = await import("../../server.js");
  const api = await startServer({ host: "127.0.0.1", port: 0, role: "web" });
  try {
    const request = browser(api);
    const opened = await request("GET", `/open?key=${loadKey(process.env)}`);
    if (opened.status !== 200) throw new Error(`Opening the Test Preview with its key failed (${opened.status}): ${opened.body}`);
    await request("GET", "/api/session");
    const homes = await request("GET", "/api/workspaces", { headers: { accept: JSON_API } });
    if (!homes.body?.data?.length) {
      const name = firstHomeName({ displayName: os.userInfo().username });
      const made = await request("POST", "/api/workspaces", {
        json: { data: { type: "workspaces", attributes: { name, slug: "you" } } },
        headers: { "content-type": JSON_API, accept: JSON_API }
      });
      if (made.body?.data?.attributes?.slug !== "you") throw new Error(`Making the Test Preview's home failed (${made.status}): ${JSON.stringify(made.body)}`);
    }
  } finally {
    await api.close();
  }
  return SINGLE_USER_EMAIL;
}

/**
 * What the fixtures add to the home they fill, once its contacts, bots and first apps are made, given the home, the
 * database, the person with their call's options and context, the Apps features and `check`, which stops on a refused
 * draft. Mercbot adds nothing.
 */
export async function testPreviewHome() {}
