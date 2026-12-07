import { inflateSync } from "node:zlib";
import { sleep } from "./helperProcess.js";

// A computer's picture of the page in front (D-154, 2026-12-07): taken once the page has drawn, and never a blank box. A
// page counts as open (webPage.js openOn) once it has loaded and gone quiet, or its text has stayed the same for a second,
// empty text included, which a site that draws itself with its scripts (X's sign-in) reaches before it has drawn a
// thing: its picture was a white box. So the picture waits for the page's first contentful paint, and one whose every
// pixel is the same colour is taken again once, then left out, the bot told the page is still loading.

/**
 * How long a page has to draw its first content (text, an image, an SVG or a canvas) before its picture is taken anyway:
 * 5 seconds, after it has already counted as open. With the second chance (`RETAKE_MS`) and two captures it stays well
 * inside the picture's own 10-second limit (webPage.js OPEN_LIMITS.screenshot), and a page that has drawn nothing 5
 * seconds after it opened is still loading, which the bot is then told rather than kept waiting.
 */
export const PAINT_MS = 5000;
/** How often the page is asked whether it has drawn, while it hasn't. */
const PAINT_POLL_MS = 100;
/** How long a page pictured blank has before it's pictured again, once: a second, as one first paint leads to more. */
export const RETAKE_MS = 1000;

/** Whether the page in `page` has drawn its first content (the Paint Timing API's first-contentful-paint). */
const hasDrawn = (page) => page.evaluate(() => performance.getEntriesByType("paint").some((entry) => entry.name === "first-contentful-paint"))
  .catch(() => false);

/**
 * Waits, up to `PAINT_MS` (counted in polls), for the page to draw its first content; answers whether it has. A tab not
 * in front draws nothing, so it's never pictured blank either.
 * @param {import("puppeteer-core").Page} page
 */
export async function painted(page) {
  for (let waited = 0; ; waited += PAINT_POLL_MS) {
    if (await hasDrawn(page)) return true;
    if (waited >= PAINT_MS) return false;
    await sleep(PAINT_POLL_MS);
  }
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Bytes per pixel of an 8-bit PNG's colour types: greyscale, RGB, greyscale with alpha, RGBA. */
const PIXEL_BYTES = Object.freeze({ 0: 1, 2: 3, 4: 2, 6: 4 });

/** The PNG filters' predictor for a byte from the one left of it (`a`), above it (`b`) and above-left (`c`). */
function predicted(filter, a, b, c) {
  if (filter === 1) return a;
  if (filter === 2) return b;
  if (filter === 3) return (a + b) >> 1;
  if (filter === 4) {
    const p = a + b - c;
    const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  }
  return 0;
}

/**
 * Whether a PNG's every pixel is the same colour: a page not drawn yet. One it can't read (not a PNG, interlaced, or not
 * 8 bits a channel, which Chrome's captures never are) is never taken for blank.
 * @param {Uint8Array} png
 */
export function isUniformPng(png) {
  const data = Buffer.from(png.buffer, png.byteOffset, png.byteLength);
  if (data.length < 33 || !data.subarray(0, 8).equals(SIGNATURE)) return false;
  const width = data.readUInt32BE(16);
  const height = data.readUInt32BE(20);
  const [depth, colour, , , interlace] = data.subarray(24, 29);
  const bpp = PIXEL_BYTES[colour];
  if (depth !== 8 || !bpp || interlace !== 0) return false;
  const parts = [];
  for (let at = 8; at + 8 <= data.length;) {
    const length = data.readUInt32BE(at);
    if (data.toString("latin1", at + 4, at + 8) === "IDAT") parts.push(data.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  let raw;
  try {
    raw = inflateSync(Buffer.concat(parts));
  } catch {
    return false;
  }
  const stride = width * bpp;
  if (raw.length < (stride + 1) * height) return false;
  let previous = Buffer.alloc(stride);
  const first = Buffer.alloc(bpp);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const row = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let x = 0; x < stride; x += 1) {
      const a = x >= bpp ? row[x - bpp] : 0;
      const c = x >= bpp ? previous[x - bpp] : 0;
      row[x] = (row[x] + predicted(filter, a, previous[x], c)) & 0xff;
    }
    if (y === 0) row.copy(first, 0, 0, bpp);
    for (let x = 0; x < stride; x += 1) {
      if (row[x] !== first[x % bpp]) return false;
    }
    previous = row;
  }
  return true;
}

/**
 * The page's picture as a JPEG, once it has drawn (`painted`, unless the caller has waited for it: `waited`), or null
 * when it's still blank after a second chance: the page is still loading, and no picture of it is kept.
 * @param {import("puppeteer-core").Page} page
 * @param {{ waited?: boolean }} [options]
 * @returns {Promise<Uint8Array | null>}
 */
export async function pagePicture(page, { waited = false } = {}) {
  if (!waited) await painted(page);
  for (let take = 0; take < 2; take += 1) {
    if (take) await sleep(RETAKE_MS);
    if (!isUniformPng(await page.screenshot({ type: "png" }))) return page.screenshot({ type: "jpeg", quality: 70 });
  }
  return null;
}
