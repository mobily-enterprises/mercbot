import { h } from "vue";
import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// The card the Builder's ask to remove a field brings to a chat (D-35): nothing happens until a person answers it, with
// the removal itself (FieldRemoval, its states proven in fieldRemovalStates), until Keep it. The removal is a stand-in
// that notes the field it was given and, as it's drawn, says what the test has it say (Keep it pressed, or done).
const shown = vi.hoisted(() => ({ fieldIds: [], says: null }));
vi.mock("../../src/components/apps/FieldRemoval.vue", () => ({
  default: {
    name: "FieldRemoval",
    props: ["fieldId"],
    emits: ["cancel", "done"],
    setup: (props, { emit }) => {
      shown.fieldIds.push(props.fieldId);
      if (shown.says) emit(...shown.says);
      return () => h("div", { class: "field-removal" }, "Remove Phone from Contacts?");
    }
  }
}));
const { default: MercbotFieldRemovalCard } = await import("../../src/components/apps/MercbotFieldRemovalCard.vue");
const MESSAGE = { body: { field: "Phone", table: "Contacts", fieldId: "f_phone" } };

/** The card drawn with its removal saying `says` (an event and what it carries): its words, and its state after. */
async function card(says = null) {
  Object.assign(shown, { fieldIds: [], says });
  let state = null;
  const { text } = await rendered(MercbotFieldRemovalCard, { message: MESSAGE }, (setup) => (state = setup));
  return { text, state: state.state };
}
/** The card as drawn in `state`. */
const drawnIn = async (state) => (await rendered(MercbotFieldRemovalCard, { message: MESSAGE }, (setup) => (setup.state = state))).text;

describe("the card asking to remove a field", () => {
  it("shows the removal of the field it names", async () => {
    const { text } = await card();
    expect([text, shown.fieldIds]).toEqual(["Remove a field · Contacts Remove Phone from Contacts?", ["f_phone"]]);
  });

  it("says the field is kept once Keep it is pressed, the removal gone", async () => {
    const { state } = await card(["cancel"]);
    expect([state, await drawnIn(state)]).toEqual(["kept", "Remove a field · Contacts Kept Phone."]);
  });

  it("keeps showing the removal, which says what it did, once it's done", async () => {
    const { state } = await card(["done", { affected: [] }]);
    expect([state, await drawnIn(state)]).toEqual(["removed", "Remove a field · Contacts Remove Phone from Contacts?"]);
  });
});
