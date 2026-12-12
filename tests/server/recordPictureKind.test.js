import assert from "node:assert/strict";
import test from "node:test";
import { pictureKind } from "../../packages/apps/src/server/recordFiles.js";

// A picture field takes PNG, JPEG, GIF and WebP, known by the start of their bytes, whatever the file's name says.
const head = (...parts) => Buffer.concat(parts.map((part) => (typeof part === "string" ? Buffer.from(part, "latin1") : Buffer.from(part))));

test("a JPEG is known by its first three bytes", () => {
  assert.equal(pictureKind(head([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10], "JFIF")), "image/jpeg");
});

test("a GIF is known by GIF8", () => {
  assert.equal(pictureKind(head("GIF89a", [0x01, 0x00])), "image/gif");
});

test("a WebP is known by RIFF and, four bytes on, WEBP", () => {
  assert.equal(pictureKind(head("RIFF", [0x24, 0x00, 0x00, 0x00], "WEBPVP8 ")), "image/webp");
});

test("a RIFF file that isn't WebP (a WAV) is no picture", () => {
  assert.equal(pictureKind(head("RIFF", [0x24, 0x00, 0x00, 0x00], "WAVEfmt ")), null);
});

test("a PNG is known by its eight-byte signature", () => {
  assert.equal(pictureKind(head([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "IHDR")), "image/png");
});

test("a PDF is no picture", () => {
  assert.equal(pictureKind(head("%PDF-1.7")), null);
});
