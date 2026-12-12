import { describe, expect, it, vi } from "vitest";
import { photoFrom, photoFromFile } from "../../src/components/mercbot/vaultPhoto.js";

// A photo for the Vault's contact form (vaultPhoto.js) is made smaller before it's sent: a JPEG at 0.85, its longest
// side at most 1600px. There's no DOM: the canvas is a stand-in that notes its size, what's drawn on it and how it's
// encoded, and gives the blob the browser would (or none, as a browser that can't encode it does).

/** A document whose canvas notes what's done with it and encodes to `blob`. */
function canvasGiving(blob) {
  const canvas = { width: 0, height: 0, drawn: [], encoded: [] };
  canvas.getContext = (kind) => ({ drawImage: (...args) => canvas.drawn.push([kind, ...args]) });
  canvas.toBlob = (done, type, quality) => {
    canvas.encoded.push([type, quality]);
    done(blob);
  };
  vi.stubGlobal("document", { createElement: (tag) => (tag === "canvas" ? canvas : null) });
  return canvas;
}

const PICTURE = { name: "the camera's frame" };
const JPEG = { type: "image/jpeg", size: 182044 };

describe("a photo made smaller to send", () => {
  it("draws a 4000×3000 picture at 1600×1200, its longest side cut to 1600px", async () => {
    const canvas = canvasGiving(JPEG);
    await photoFrom(PICTURE, 4000, 3000);
    expect([canvas.width, canvas.height, canvas.drawn]).toEqual([1600, 1200, [["2d", PICTURE, 0, 0, 1600, 1200]]]);
  });

  it("cuts a tall picture's height, its longest side, to 1600px", async () => {
    const canvas = canvasGiving(JPEG);
    await photoFrom(PICTURE, 3024, 4032);
    expect([canvas.width, canvas.height]).toEqual([1200, 1600]);
  });

  it("keeps a picture already smaller than 1600px at its own size", async () => {
    const canvas = canvasGiving(JPEG);
    await photoFrom(PICTURE, 800, 600);
    expect([canvas.width, canvas.height]).toEqual([800, 600]);
  });

  it("never makes a side narrower than 1px", async () => {
    const canvas = canvasGiving(JPEG);
    await photoFrom(PICTURE, 16000, 2);
    expect([canvas.width, canvas.height]).toEqual([1600, 1]);
  });

  it("gives the picture as a JPEG at 0.85", async () => {
    const canvas = canvasGiving(JPEG);
    const photo = await photoFrom(PICTURE, 800, 600);
    expect([photo, canvas.encoded]).toEqual([JPEG, [["image/jpeg", 0.85]]]);
  });

  it("is refused in Mercbot's words when the browser makes no photo", async () => {
    canvasGiving(null);
    await expect(photoFrom(PICTURE, 800, 600)).rejects.toThrow(new Error("The photo couldn't be made."));
  });

  it("makes a chosen file smaller from its opened picture, and lets the picture go", async () => {
    const canvas = canvasGiving(JPEG);
    const bitmap = { width: 4000, height: 3000, closed: 0, close() { this.closed += 1; } };
    const file = { name: "card.heic" };
    const opened = [];
    vi.stubGlobal("createImageBitmap", async (chosen) => { opened.push(chosen); return bitmap; });
    const photo = await photoFromFile(file);
    expect([photo, opened, canvas.drawn, bitmap.closed]).toEqual([JPEG, [file], [["2d", bitmap, 0, 0, 1600, 1200]], 1]);
  });

  it("lets the opened picture go when the photo couldn't be made from it", async () => {
    canvasGiving(null);
    const bitmap = { width: 800, height: 600, closed: 0, close() { this.closed += 1; } };
    vi.stubGlobal("createImageBitmap", async () => bitmap);
    await expect(photoFromFile({ name: "card.heic" })).rejects.toThrow(new Error("The photo couldn't be made."));
    expect(bitmap.closed).toBe(1);
  });
});
