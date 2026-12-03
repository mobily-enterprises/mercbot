import { defineComponent, h, nextTick, ref, shallowRef } from "vue";
import { expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The place picker opens at its start place, once, as it opens (MercbotPlacePicker.vue): the places list read again
// while it's open (an upload's news, a live event) never takes the person back there from the place they chose. It did:
// the open-watch compared a new array each time, so every new places list counted as opening again (files.spec flaked).
vi.mock("vuetify", () => ({ useDisplay: () => ({ xs: ref(false) }) }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  filesApi: { list: async (_botId, folder) => ({ path: folder, entries: [] }) }
}));

const { orderPlaces } = await import("../../src/components/files/filePlaces.js");
const { default: MercbotPlacePicker } = await import("../../src/components/files/MercbotPlacePicker.vue");

const listed = () => orderPlaces([
  { kind: "home", label: "Home files" },
  { kind: "bot", botId: "3", name: "Ledger", color: "blue", shape: "cloud" },
  { kind: "chat", chatId: "20", title: "Garden", private: false, direct: null, archived: false }
]);

it("keeps the place chosen when the places are read again while it's open", async () => {
  const places = shallowRef(listed());
  let picker = null;
  const start = places.value[0].key;
  const chosen = places.value[1].key;
  const mounted = bareMount(defineComponent({
    setup: () => () => {
      picker = h(MercbotPlacePicker, { modelValue: true, mode: "copy", path: "/files/shared/a.txt", start, from: start, places: places.value, more: false });
      return picker;
    }
  }));
  expect(picker.component.setupState.placeKey).toBe(start);
  picker.component.setupState.choosePlace(chosen);
  places.value = listed();
  await nextTick();
  expect(picker.component.setupState.placeKey).toBe(chosen);
  mounted.unmount();
});
