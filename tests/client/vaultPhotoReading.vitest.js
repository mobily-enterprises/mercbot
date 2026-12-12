import { beforeEach, describe, expect, it, vi } from "vitest";
import { elements, rendered, wordsIn } from "./ssrRendered.js";
import { promiseSteps } from "./settle.js";

// The Vault's photo reader (MercbotVaultPhoto.vue) reads one photo at a time: while one is read it says so, Scan with
// camera and Upload a photo say they're unavailable (keeping the keyboard's focus), and neither starts anything. The
// photo's reading is a stand-in that never answers; the camera and the file picker are stand-ins noting each start.
const reading = vi.hoisted(() => ({ asked: 0 }));
vi.mock("../../src/components/mercbot/accountApi.js", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, accountApi: { ...real.accountApi, readVaultPhoto: () => { reading.asked += 1; return new Promise(() => {}); } } };
});
vi.mock("../../src/components/mercbot/vaultPhoto.js", () => ({ photoFromFile: async () => "photo", photoFrom: async () => "photo" }));
const { default: MercbotVaultPhoto } = await import("../../src/components/mercbot/MercbotVaultPhoto.vue");

const camera = { starts: 0 };
beforeEach(() => {
  camera.starts = 0;
  reading.asked = 0;
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: () => { camera.starts += 1; return new Promise(() => {}); } } });
});

/** The person chooses a photo, and it's being read (its reading never answers). */
async function choosePhoto(setup, name = "card.jpg") {
  setup.chooseFile({ target: { files: [new File(["…"], name)], value: name } });
  await promiseSteps();
}

describe("the Vault's photo reader while a photo is read", () => {
  it("says it's reading the photo", async () => {
    const { html } = await rendered(MercbotVaultPhoto, {}, (setup) => choosePhoto(setup));
    expect(wordsIn(html, /role="status"/u)).toEqual(["Reading the photo…"]);
  });

  it("says Scan with camera and Upload a photo are unavailable, keeping them focusable", async () => {
    const { html } = await rendered(MercbotVaultPhoto, {}, (setup) => choosePhoto(setup));
    expect(elements(html, /class="mb-set-pill"/u).map((pill) => [pill["aria-disabled"], "disabled" in pill])).toEqual([["true", false], ["true", false]]);
  });

  it("starts no camera when Scan with camera is pressed", async () => {
    await rendered(MercbotVaultPhoto, {}, async (setup) => {
      await choosePhoto(setup);
      setup.startCamera();
      await promiseSteps();
    });
    expect([camera.starts, reading.asked]).toEqual([0, 1]);
  });

  it("opens no file picker when Upload a photo is pressed", async () => {
    const picker = { opened: 0 };
    await rendered(MercbotVaultPhoto, {}, async (setup) => {
      setup.picker = { click: () => { picker.opened += 1; } };
      await choosePhoto(setup);
      setup.pick();
    });
    expect(picker.opened).toBe(0);
  });

  it("reads no second photo chosen meanwhile", async () => {
    await rendered(MercbotVaultPhoto, {}, async (setup) => {
      await choosePhoto(setup);
      await choosePhoto(setup, "letter.jpg");
    });
    expect(reading.asked).toBe(1);
  });
});
