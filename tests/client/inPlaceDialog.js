import { defineComponent, h } from "vue";

// Vuetify's dialog as it is once open in a browser, its content rendered in place (on the server Vuetify's overlays
// render nothing). A test stands it in: vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js")).
export const VDialog = defineComponent({ name: "VDialog", setup: (_props, { slots }) => () => h("div", { class: "v-dialog" }, slots.default?.()) });
