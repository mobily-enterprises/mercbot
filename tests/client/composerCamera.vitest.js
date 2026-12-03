import { effectScope, h, nextTick, reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Take a photo (D-230, the person's report of 2026-12-03: on Android, Camera went to the phone's camera app, and after
// the photo was accepted Mercbot came back on its loading screen without it). The photo is taken inside the page, so the
// page never goes behind the camera app; and a page that starts again while the device's chooser was open says the
// photo didn't arrive. The camera, the canvas and the tab's session storage are stand-ins; the clock is the test's.
vi.mock("../../src/components/mercbot/MercbotDialogFrame.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotIconButton.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotPill.vue", () => ({ default: { render: () => null } }));

const camera = { asked: [], stopped: 0, refuse: null };
function stubCamera({ media = true } = {}) {
  camera.asked = [];
  camera.stopped = 0;
  camera.refuse = null;
  vi.stubGlobal("navigator", media ? {
    mediaDevices: {
      getUserMedia: async (constraints) => {
        camera.asked.push(constraints);
        if (camera.refuse) throw Object.assign(new Error("refused"), { name: camera.refuse });
        return { getTracks: () => [{ stop: () => { camera.stopped += 1; } }] };
      }
    }
  } : {});
  vi.stubGlobal("document", {
    createElement: () => ({
      getContext: () => ({ drawImage() {} }),
      toBlob: (done, type) => done(new Blob(["photo"], { type }))
    })
  });
}
const settle = async () => {
  for (let turn = 0; turn < 5; turn += 1) await nextTick();
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 3, 16, 57, 42));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("taking a photo inside the page (D-230)", () => {
  it("opens the back camera in the page, and Take photo gives a JPEG named for when it was taken, the camera turned off", async () => {
    stubCamera();
    const { useCamera } = await import("../../src/components/mercbot/useCamera.js");
    const scope = effectScope();
    const view = scope.run(() => useCamera());
    view.video.value = { videoWidth: 4000, videoHeight: 3000 };
    await view.open();
    expect(camera.asked).toEqual([{ video: { facingMode: "environment" }, audio: false }]);
    expect(view.video.value.srcObject.getTracks()).toHaveLength(1);
    const photo = await view.take();
    expect([photo.name, photo.type, await photo.text()]).toEqual(["Photo 2026-12-03 at 16.57.42.jpg", "image/jpeg", "photo"]);
    expect([camera.stopped, view.showing.value]).toEqual([1, false]);
    scope.stop();
  });

  it("turns to the front camera with Switch camera, turning the back one off", async () => {
    stubCamera();
    const { useCamera } = await import("../../src/components/mercbot/useCamera.js");
    const scope = effectScope();
    const view = scope.run(() => useCamera());
    await view.open();
    await view.flip();
    expect(camera.asked.map((asked) => asked.video.facingMode)).toEqual(["environment", "user"]);
    expect(camera.stopped).toBe(1);
    scope.stop();
    expect(camera.stopped, "closing the view turns the camera off").toBe(2);
  });

  it("says why when the camera isn't allowed, and when the browser has none", async () => {
    stubCamera();
    const { useCamera } = await import("../../src/components/mercbot/useCamera.js");
    const scope = effectScope();
    const view = scope.run(() => useCamera());
    camera.refuse = "NotAllowedError";
    await view.open();
    expect(view.problem.value).toBe("Mercbot isn't allowed to use your camera. Allow it in your browser's settings for this site, then try again.");
    expect(await view.take()).toBe(null);
    expect(view.problem.value).toBe("The camera isn't showing anything yet. Try again in a moment.");
    scope.stop();
    stubCamera({ media: false });
    const none = effectScope();
    const bare = none.run(() => useCamera());
    await bare.open();
    expect(bare.problem.value).toBe("This browser can't use a camera here. Attach a photo you've already taken instead.");
    none.stop();
  });

  it("hands the photo taken in its dialog to the composer, which attaches it, and closes", async () => {
    stubCamera();
    const { default: MercbotCameraDialog } = await import("../../src/components/mercbot/MercbotCameraDialog.vue");
    const props = reactive({ modelValue: true, photos: [] });
    let dialog = null;
    const mounted = bareMount({
      render: () => h(MercbotCameraDialog, {
        modelValue: props.modelValue,
        "onUpdate:modelValue": (value) => { props.modelValue = value; },
        onPhoto: (photo) => props.photos.push(photo.name),
        ref: (found) => { if (found) dialog = found.$; }
      })
    });
    await settle();
    expect(camera.asked).toHaveLength(1);
    dialog.setupState.video = { videoWidth: 1280, videoHeight: 960 };
    await settle();
    await dialog.setupState.takePhoto();
    await settle();
    expect(props.photos).toEqual(["Photo 2026-12-03 at 16.57.42.jpg"]);
    expect([props.modelValue, camera.stopped]).toEqual([false, 1]);
    mounted.unmount();
  });
});

describe("a photo lost on the way back from the phone's camera app (D-230)", () => {
  /** A tab's session storage, kept across the page starting again. */
  function stubTab() {
    const kept = new Map();
    vi.stubGlobal("window", {
      sessionStorage: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) }
    });
  }

  it("is told once by a page that starts again while the device's chooser was open", async () => {
    stubTab();
    (await import("../../src/components/mercbot/lostPhoto.js")).noteChoosing();
    vi.resetModules();
    vi.setSystemTime(new Date(2026, 11, 3, 16, 58, 30));
    const restarted = await import("../../src/components/mercbot/lostPhoto.js");
    expect([restarted.lostAtStart(), restarted.lostAtStart()]).toEqual(["chooser", ""]);
  });

  it("is not told after the chooser answered, nor ten minutes after it opened", async () => {
    stubTab();
    const page = await import("../../src/components/mercbot/lostPhoto.js");
    page.noteChoosing();
    page.choosingDone();
    vi.resetModules();
    expect((await import("../../src/components/mercbot/lostPhoto.js")).lostAtStart()).toBe("");
    vi.resetModules();
    (await import("../../src/components/mercbot/lostPhoto.js")).noteChoosing();
    vi.resetModules();
    vi.setSystemTime(new Date(2026, 11, 3, 17, 7, 42));
    expect((await import("../../src/components/mercbot/lostPhoto.js")).lostAtStart()).toBe("");
  });

  // The walk's case (User experience pass): the photo came back from the chooser and showed in the composer, then the
  // page started again before it was sent.
  it("is told once by a page that starts again while a photo picked in the chooser waited to be sent", async () => {
    stubTab();
    const page = await import("../../src/components/mercbot/lostPhoto.js");
    page.noteChoosing();
    page.choosingAnswered([new File(["photo"], "IMG_0001.jpg", { type: "image/jpeg" })]);
    vi.resetModules();
    const restarted = await import("../../src/components/mercbot/lostPhoto.js");
    expect([restarted.lostAtStart(), restarted.lostAtStart()]).toEqual(["picked", ""]);
  });

  it("is not told once the picked photo was sent or taken away, nor for a file that isn't a photo", async () => {
    stubTab();
    const page = await import("../../src/components/mercbot/lostPhoto.js");
    page.noteChoosing();
    page.choosingAnswered([new File(["photo"], "IMG_0001.jpg", { type: "image/jpeg" })]);
    page.choosingDone();
    vi.resetModules();
    expect((await import("../../src/components/mercbot/lostPhoto.js")).lostAtStart()).toBe("");
    vi.resetModules();
    const again = await import("../../src/components/mercbot/lostPhoto.js");
    again.noteChoosing();
    again.choosingAnswered([new File(["a,b"], "list.csv", { type: "text/csv" })]);
    vi.resetModules();
    expect((await import("../../src/components/mercbot/lostPhoto.js")).lostAtStart()).toBe("");
  });

  it("says what happened and offers Take a photo on a phone or tablet", async () => {
    const { lostNotice } = await import("../../src/components/mercbot/lostPhoto.js");
    expect(lostNotice("chooser", { touch: true })).toEqual({
      title: "Your photo didn't arrive.",
      text: "Your phone closed Mercbot while its camera app was open. Take it with Take a photo, which keeps Mercbot open."
    });
    expect(lostNotice("picked", { touch: true })).toEqual({
      title: "Your photo didn't arrive.",
      text: "Mercbot started again before it was sent. Take it with Take a photo, which keeps Mercbot open."
    });
    expect(lostNotice("picked", { touch: false })).toEqual({
      title: "Your photo didn't arrive.",
      text: "Mercbot started again before it was sent. Attach it again."
    });
  });
});

describe("an app's picture field (D-140, D-230)", () => {
  it("takes its photo inside the page too, never through the phone's camera app", async () => {
    // A phone: its pointer is coarse.
    vi.doMock("@/browser.js", () => ({ pageMatchesMedia: (query) => query === "(pointer: coarse)" }));
    const { createSSRApp } = await import("vue");
    const { renderToString } = await import("vue/server-renderer");
    const { createVuetify } = await import("vuetify");
    const { createMaterialVuetifyOptions } = await import("@jskit-ai/material-web/client");
    const { theme } = await import("../../src/theme/index.js");
    const { default: RecordFileField } = await import("../../src/components/apps/RecordFileField.vue");
    let field = null;
    const chosen = [];
    const app = createSSRApp({
      render: () => h(RecordFileField, {
        field: { key: "photo", label: "Photo", type: "image" },
        "onUpdate:chosen": (file) => chosen.push(file.name)
      })
    });
    app.mixin({ serverPrefetch() { if (this.$.type === RecordFileField) field = this.$; } });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    const html = await renderToString(app);
    expect(html).toContain("Take a photo");
    expect(html).not.toContain("capture=");
    // The photo its camera dialog gives is the field's chosen file, as a chosen picture is.
    field.setupState.photoTaken(new File(["photo"], "Photo 2026-12-03 at 16.57.42.jpg", { type: "image/jpeg" }));
    expect(chosen).toEqual(["Photo 2026-12-03 at 16.57.42.jpg"]);
  });
});
