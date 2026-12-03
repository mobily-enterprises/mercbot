import { h } from "vue";
import { VIcon } from "vuetify/components";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Take a photo's dialog (D-230) when the camera can't start: its message says "Try again", so a Try again button stands
// beside it and starts the camera again; and Switch camera wears a camera-switch icon, never the circling arrow that
// reads as "try again" (User experience pass). The camera is a stand-in that refuses as the test says; the dialog's
// frame shows its body and its actions in place.
vi.mock("../../src/components/mercbot/MercbotDialogFrame.vue", () => ({
  default: { setup: (_props, { slots }) => () => h("div", [slots.default?.(), slots.actions?.()]) }
}));
const camera = vi.hoisted(() => ({ asked: 0, refuse: "NotReadableError" }));
function stubCamera() {
  vi.stubGlobal("navigator", {
    mediaDevices: {
      getUserMedia: async () => {
        camera.asked += 1;
        if (camera.refuse) throw Object.assign(new Error("busy"), { name: camera.refuse });
        return { getTracks: () => [] };
      }
    }
  });
}
const { default: MercbotCameraDialog } = await import("../../src/components/mercbot/MercbotCameraDialog.vue");
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
/** The button whose aria-label or words are `name`, as HTML. */
const button = (html, name) => [...html.matchAll(/<button[\s\S]*?<\/button>/gu)].map(([found]) => found)
  .find((found) => found.includes(`aria-label="${name}"`) || found.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim() === name) || "";

afterEach(() => {
  vi.unstubAllGlobals();
  camera.asked = 0;
  camera.refuse = "NotReadableError";
});

describe("the camera dialog when the camera can't start", () => {
  it("offers Try again beside its message, which starts the camera again", async () => {
    stubCamera();
    const { html, setup } = await rendered(MercbotCameraDialog, { modelValue: true }, settle);
    expect(html).toContain("Your camera couldn't be started. Try again, or attach a photo you've already taken.");
    expect(button(html, "Try again")).not.toBe("");
    camera.refuse = null;
    await setup.retry();
    expect([camera.asked, setup.camera.problem.value, setup.camera.ready.value]).toEqual([2, "", true]);
  });

  it("offers no Try again where the browser has no camera at all", async () => {
    vi.stubGlobal("navigator", {});
    const { html } = await rendered(MercbotCameraDialog, { modelValue: true }, settle);
    expect(html).toContain("This browser can't use a camera here.");
    expect(button(html, "Try again")).toBe("");
  });

  it("shows Switch camera with a camera-switch icon, not the refresh arrow", async () => {
    stubCamera();
    const { html } = await rendered(MercbotCameraDialog, { modelValue: true }, settle);
    const switching = button(html, "Switch camera");
    const refreshPath = (await rendered({ render: () => h(VIcon, { icon: "$refresh" }) })).html.match(/ d="([^"]+)"/u)?.[1];
    expect([switching !== "", Boolean(refreshPath)]).toEqual([true, true]);
    expect(switching).not.toContain(refreshPath);
  });
});
