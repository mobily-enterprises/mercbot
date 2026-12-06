import { afterEach, describe, expect, it } from "vitest";
import { NO_NATIVE_SOURCE, configureNativeSource } from "@jskit-ai/uploads-runtime/client";
import RecordFileField from "../../src/components/apps/RecordFileField.vue";
import { rendered } from "./ssrRendered.js";

// A record's file or picture field inside a phone app (RecordFileField.vue, JSKIT's uploads.nativeSource): Choose takes
// a picture from the phone's photos and a file from its files picker, one at a time, a picture only of the kinds a
// picture field takes; Take a photo is the phone's camera and Scan a document its scanner; each hands the field the
// file the person chose, and a source that fails says why, in its own words, under the field. The phone's sources are
// a stand-in that notes what it's asked.
const FILE = { key: "file", label: "Book file", type: "file", options: {} };
const PICTURE = { key: "photo", label: "Photo", type: "image", options: {} };
const PICTURE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

afterEach(() => configureNativeSource(NO_NATIVE_SOURCE));

/**
 * The field for `field` after `act(setup)` with `pick` as the phone's sources' answer: what each source was asked, the
 * files the field was handed, and the words it shows under it (its alerts).
 */
async function fieldInPhoneApp(field, pick, act) {
  const asked = [];
  const chosen = [];
  let handed = () => {};
  const handedOne = () => new Promise((resolve) => { handed = resolve; });
  configureNativeSource({ available: true, sources: ["camera", "photos", "scan", "files"], pick: async (source, options) => { asked.push([source, options]); return pick(source); } });
  const { html } = await rendered(RecordFileField, { field, "onUpdate:chosen": (file) => { chosen.push(file.name); handed(); } }, (setup) => act(setup, handedOne));
  return { asked, chosen, alerts: [...html.matchAll(/role="alert"[^>]*>([^<]*)</gu)].map(([, words]) => words) };
}

describe("a record's file or picture field inside a phone app", () => {
  it("chooses a picture from the phone's photos, only of the kinds a picture field takes, and hands it to the field", async () => {
    const seen = await fieldInPhoneApp(PICTURE, (source) => [{ name: `${source}.jpg` }], async (setup, handedOne) => {
      const handed = handedOne();
      setup.choose();
      await handed;
    });
    expect(seen).toEqual({ asked: [["photos", { accept: PICTURE_TYPES, multiple: false }]], chosen: ["photos.jpg"], alerts: [] });
  });

  it("chooses a file from the phone's files picker, of any kind, and hands it to the field", async () => {
    const seen = await fieldInPhoneApp(FILE, () => [{ name: "plan.pdf" }], async (setup, handedOne) => {
      const handed = handedOne();
      setup.choose();
      await handed;
    });
    expect(seen).toEqual({ asked: [["files", { accept: undefined, multiple: false }]], chosen: ["plan.pdf"], alerts: [] });
  });

  it("takes a photo with the phone's camera and scans a document with its scanner", async () => {
    const photo = await fieldInPhoneApp(PICTURE, () => [{ name: "camera.jpg" }], (setup) => setup.takePhoto());
    const scan = await fieldInPhoneApp(FILE, () => [{ name: "scan.pdf" }], (setup) => setup.fromPhone("scan"));
    expect([photo.asked, photo.chosen, scan.asked, scan.chosen]).toEqual([
      [["camera", { accept: PICTURE_TYPES, multiple: false }]], ["camera.jpg"],
      [["scan", { accept: undefined, multiple: false }]], ["scan.pdf"]
    ]);
  });

  it("hands the field nothing when the person chose nothing", async () => {
    const seen = await fieldInPhoneApp(PICTURE, () => [], (setup) => setup.takePhoto());
    expect([seen.chosen, seen.alerts]).toEqual([[], []]);
  });

  it("says why a source failed, in its own words, under the field", async () => {
    const seen = await fieldInPhoneApp(PICTURE, () => { throw new Error("Allow the camera in the phone's settings."); }, (setup) => setup.takePhoto());
    expect([seen.chosen, seen.alerts]).toEqual([[], ["Allow the camera in the phone's settings."]]);
  });

  it("says that it didn't work when a source failed without words", async () => {
    const seen = await fieldInPhoneApp(FILE, () => { throw new Error(""); }, (setup) => setup.fromPhone("scan"));
    expect(seen.alerts).toEqual(["That didn't work. Try again."]);
  });
});

describe("a picture field's Take a photo on the web", () => {
  it("opens Mercbot's own camera, asking the phone for nothing", async () => {
    let photographing = null;
    await rendered(RecordFileField, { field: PICTURE }, (setup) => {
      setup.takePhoto();
      photographing = setup.photographing;
    });
    expect(photographing).toBe(true);
  });
});
