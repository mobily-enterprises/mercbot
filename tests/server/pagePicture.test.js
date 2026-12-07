import assert from "node:assert/strict";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { isUniformPng } from "../../packages/computer/src/server/pagePicture.js";

// A computer's picture is never a blank box (D-154, 2026-12-07): one whose every pixel is the same colour is a page not
// drawn yet. These PNGs are made here, each row with the filter a test names, as Chrome's own may use any of the five.

const WHITE = [255, 255, 255, 255];

/** A PNG chunk: its length, type, data and CRC. */
function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), data])));
  return Buffer.concat([length, Buffer.from(type), data, sum]);
}

/**
 * An 8-bit RGBA PNG of `pixels` (rows of [r, g, b, a]), each row filtered with `filter` (0 none, 1 Sub, 2 Up, 3 Average,
 * 4 Paeth), as the PNG specification defines them.
 */
function png(pixels, filter = 0) {
  const height = pixels.length;
  const width = pixels[0].length;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const raw = pixels.map((row) => Buffer.from(row.flat()));
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  const rows = raw.map((row, y) => {
    const up = y ? raw[y - 1] : Buffer.alloc(row.length);
    const out = Buffer.alloc(row.length + 1);
    out[0] = filter;
    for (let x = 0; x < row.length; x += 1) {
      const a = x >= 4 ? row[x - 4] : 0;
      const c = x >= 4 ? up[x - 4] : 0;
      const predicted = [0, a, up[x], (a + up[x]) >> 1, paeth(a, up[x], c)][filter];
      out[x + 1] = (row[x] - predicted) & 0xff;
    }
    return out;
  });
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

const sized = (width, height, colour) => Array.from({ length: height }, () => Array.from({ length: width }, () => colour));

test("a white picture is uniform", () => {
  assert.equal(isUniformPng(png(sized(16, 10, WHITE))), true);
});

test("a white picture is uniform whichever filter its rows were written with", () => {
  assert.deepEqual([1, 2, 3, 4].map((filter) => isUniformPng(png(sized(16, 10, WHITE), filter))), [true, true, true, true]);
});

test("a picture with one dark pixel, its last, isn't uniform, whichever filter its rows were written with", () => {
  const pixels = sized(16, 10, WHITE);
  pixels[9][15] = [20, 30, 40, 255];
  assert.deepEqual([0, 1, 2, 3, 4].map((filter) => isUniformPng(png(pixels, filter))), [false, false, false, false, false]);
});

test("what isn't a PNG it can read is never taken for a blank picture", () => {
  assert.equal(isUniformPng(Buffer.from("not a picture")), false);
});
