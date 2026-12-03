import { defineComponent, h, provide, reactive, ref, shallowRef } from "vue";
import { expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppDialog from "../../src/components/apps/AppDialog.vue";
import { bareMount } from "./bareMount.js";

vi.mock("vuetify", () => ({ useDisplay: () => ({ xs: ref(false) }) }));
vi.mock("../../src/components/apps/AppNode.vue", () => ({ default: { render: () => null } }));

// An app's frame hands its parts the screen on show through one stand-in (AppFrame.vue), and has none for a moment as
// Publish opens the live version in the draft's place: the draft's dialog, still there until the frame draws again,
// never fails on it (the "Attention required" dialog it raised in apps.spec.ts).
it("an app's dialog stays quiet while its frame has no screen on show", () => {
  const shown = shallowRef(reactive({ dialogs: {}, evaluate: (value) => value }));
  const errors = [];
  const mounted = bareMount(defineComponent({
    setup() {
      provide(APP_SCREEN_KEY, new Proxy({}, { get: (_target, key) => shown.value?.[key] }));
      return () => h(AppDialog, { node: { type: "dialog", key: "add", title: "Add", content: [] }, path: "content/0" });
    }
  }));
  try {
    shown.value = null;
  } catch (error) {
    errors.push(error.message);
  }
  expect(errors).toEqual([]);
  mounted.unmount();
});
