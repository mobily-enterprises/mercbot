import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// Mercbot installs from its address (D-133). On Android, Chrome makes it an app of its own (a WebAPK), which opens
// straight to Mercbot's launch screen, only when the site meets Chrome's install criteria; otherwise Chrome adds a
// shortcut, which Chrome opens, its own logo first. The launch screen is the manifest's icon on its background colour,
// and the page's splash (index.html) takes over from it in the same colour.

const read = (file) => readFile(new URL(`../../${file}`, import.meta.url));
const manifest = JSON.parse(await read("src/public/manifest.webmanifest"));
const page = String(await read("index.html"));

/** A PNG's width and height, from its header. */
async function pngSize(src) {
  const png = await read(`src/public${src}`);
  assert.equal(png.subarray(1, 4).toString("latin1"), "PNG", src);
  return `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;
}

test("the manifest meets Chrome's install criteria: a name, an id, the whole site in standalone, no store app preferred", () => {
  assert.equal(manifest.name, "Mercbot");
  assert.equal(manifest.short_name, "Mercbot");
  assert.equal(manifest.id, "/");
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.prefer_related_applications, undefined);
  assert.match(page, /<link rel="manifest" href="\/manifest\.webmanifest" \/>/u);
});

test("its icons are PNGs of the sizes they say: 192 and 512 for any use, and a 512 maskable one for Android's shapes", async () => {
  const icons = [];
  for (const icon of manifest.icons) icons.push({ ...icon, actual: await pngSize(icon.src) });
  assert.deepEqual(icons.map(({ sizes, type, purpose, actual }) => [purpose, sizes, type, actual]), [
    ["any", "192x192", "image/png", "192x192"],
    ["any", "512x512", "image/png", "512x512"],
    ["maskable", "512x512", "image/png", "512x512"]
  ]);
});

test("the launch screen's background and bar are the splash's light background, so the page takes over in the same colour", () => {
  const splashBackground = /#startup-shell \{\s*--startup-background: (#[0-9a-f]{6});/u.exec(page)?.[1];
  const lightBar = /<meta name="theme-color" content="(#[0-9a-f]{6})" media="\(prefers-color-scheme: light\)" \/>/u.exec(page)?.[1];
  assert.equal(splashBackground, "#f9f9ff");
  assert.equal(manifest.background_color, splashBackground);
  assert.equal(manifest.theme_color, lightBar);
});

test("the service worker answers the app's own requests, as Chrome's install prompt needs (a fetch handler)", async () => {
  assert.match(String(await read("src/public/sw.js")), /self\.addEventListener\("fetch", \(event\) => \{/u);
});
