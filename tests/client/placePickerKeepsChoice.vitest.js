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

// A search for an older room or chat answers with places that may leave out the chat chosen before it: the picker still
// offers it, and choosing says it, so a copy or move never goes to no place ("That couldn't be moved.").
it("still offers and chooses the chat chosen when a search's places leave it out", async () => {
  const places = shallowRef(listed());
  const chose = [];
  let picker = null;
  const start = places.value[0].key;
  const mounted = bareMount(defineComponent({
    setup: () => () => {
      picker = h(MercbotPlacePicker, {
        modelValue: true, mode: "copy", path: "/files/shared/a.txt", start, from: start, places: places.value, more: true,
        onChoose: (choice) => chose.push(choice)
      });
      return picker;
    }
  }));
  picker.component.setupState.choosePlace("chat:20");
  await vi.waitFor(() => expect(picker.component.setupState.current).toBeTruthy());
  places.value = listed().filter((item) => item.key !== "chat:20");
  await nextTick();
  const state = picker.component.setupState;
  expect([state.offered.map((item) => item.key), state.ready]).toEqual([["home", "db", "bot:3", "chat:20"], true]);
  state.choose();
  expect(chose.map(({ to, folder }) => [to?.key, folder])).toEqual([["chat:20", "/files/chat"]]);
  mounted.unmount();
});
