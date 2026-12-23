import { describe, expect, it } from "vitest";
import MercbotPeek from "../../src/components/mercbot/MercbotPeek.vue";
import { peekOf } from "../../src/components/mercbot/tappables.js";
import { bareMountChild } from "./bareMount.js";

// A peek (MercbotPeek.vue, design P6) closes on a tap anywhere else, the keyboard staying where the tap put it; a tap on
// the peek itself, or on the thing it hangs from (whose second tap acts), leaves it open. The client tests have no DOM:
// the peek's bubble and the thing are elements that know what is inside them, and each tap is the page's pointerdown
// as the peek hears it (`onPointer`, which it listens with on the page while it shows).
describe("a peek", () => {
  it("closes on a tap outside it and its thing, the keyboard left where it is, and stays open on a tap on either", () => {
    const face = { name: "the thing's face" };
    const action = { name: "the peek's action" };
    const anchor = { contains: (target) => target === anchor || target === face };
    const closed = [];
    const mounted = bareMountChild(MercbotPeek, () => ({
      peek: peekOf("clock", { chat: { id: "4", title: "Garden plans" }, title: "Garden plans", guideName: "Mercbot" }, { addPeople: true, addBots: true }),
      anchor,
      onClose: (how) => closed.push(how)
    }));
    // Its bubble, as the page draws it (a bare mount draws none), holding its action.
    mounted.state().bubble = { contains: (target) => target === action };
    const after = [];
    for (const target of [anchor, face, action, { name: "the page" }]) {
      mounted.state().onPointer({ target });
      after.push(closed.length);
    }
    mounted.unmount();
    expect([after, closed]).toEqual([[0, 0, 0, 1], [{ focus: false }]]);
  });
});
