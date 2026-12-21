import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import Fastify from "fastify";
import { serveBuild } from "../../server.js";

// What the installed app offers besides opening Mercbot (D-133): its shortcuts (New room, Recurring tasks, Home files), the
// share target that takes what another app shares into a chat, and the screenshots an install shows, a phone's and a
// computer's. The pictures it names are served as PNGs: by the server's built files (serveBuild), over src/public, the
// folder Vite copies to the build's root as it is.
const PUBLIC = fileURLToPath(new URL("../../src/public", import.meta.url));
const manifest = JSON.parse(await readFile(`${PUBLIC}/manifest.webmanifest`, "utf8"));

test("its shortcuts are New room, Recurring tasks and Home files, each opening its place with Mercbot's icon", () => {
  assert.deepEqual(manifest.shortcuts, [
    { name: "New room", url: "/?go=new-chat", icons: [{ src: "/app-icons/icon-192.png", sizes: "192x192" }] },
    { name: "Recurring tasks", url: "/?settings=recurring-tasks", icons: [{ src: "/app-icons/icon-192.png", sizes: "192x192" }] },
    { name: "Home files", url: "/?go=files", icons: [{ src: "/app-icons/icon-192.png", sizes: "192x192" }] }
  ]);
});

test("its share target posts what's shared to /share as a form with files", () => {
  assert.deepEqual(manifest.share_target, {
    action: "/share",
    method: "POST",
    enctype: "multipart/form-data",
    params: { title: "title", text: "text", url: "url", files: [{ name: "files", accept: ["*/*"] }] }
  });
});

test("its screenshots are a phone's and a computer's, narrow and wide", () => {
  assert.deepEqual(manifest.screenshots.map(({ src, sizes, form_factor: formFactor }) => [src, sizes, formFactor]), [
    ["/app-screens/phone.png", "390x844", "narrow"],
    ["/app-screens/desktop.png", "1280x800", "wide"]
  ]);
});

test("every icon and screenshot it names is served as a PNG", async (context) => {
  const app = Fastify();
  context.after(() => app.close());
  await serveBuild(app, { distRoot: PUBLIC, spaDocument: "<!doctype html><title>Mercbot</title>", env: { APP_ENV: "test" } });
  const served = [];
  for (const image of [...manifest.icons, ...manifest.screenshots]) {
    const answer = await app.inject({ method: "GET", url: image.src });
    served.push([image.src, answer.statusCode, answer.headers["content-type"]]);
  }
  assert.deepEqual(served, [...manifest.icons, ...manifest.screenshots].map((image) => [image.src, 200, "image/png"]));
});
