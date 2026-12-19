import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { resolveConfig } from "vite";

// In development Vite serves the pages, and hands the server only the addresses its proxy names (vite.config.mjs).
// What the server answers under /.well-known (the phone apps' app links, JSKIT's; a copy's security.txt) is handed on
// too, so development answers them as a release does, never with the app's page.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Whether the dev server's proxy hands `address` to the server: a key starting with ^ is a pattern, any other a prefix. */
function proxied(proxy, address) {
  return Object.keys(proxy).some((key) => (key.startsWith("^") ? new RegExp(key, "u").test(address) : address.startsWith(key)));
}

test("in development the server answers what is under /.well-known, and Vite the pages", async () => {
  const config = await resolveConfig({ root: ROOT, configFile: path.join(ROOT, "vite.config.mjs"), mode: "development", logLevel: "silent" }, "serve");
  const addresses = ["/.well-known/security.txt", "/.well-known/assetlinks.json", "/help/privacy", "/w/home"];
  assert.deepEqual(addresses.map((address) => proxied(config.server.proxy, address)), [true, true, false, false]);
});
