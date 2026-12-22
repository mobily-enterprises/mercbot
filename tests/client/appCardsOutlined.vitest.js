import { describe, expect, it } from "vitest";
import { rule, stylesOf } from "./componentStyles.js";

// An app's cards are Material 3's outlined card: the surface colour, set apart by a 1px outline-variant edge, with 12px
// corners; never a container fill as well as an edge, which is no Material 3 card.
describe("an app's card", () => {
  const card = () => rule(stylesOf("components/apps/AppCards.vue"), ".app-cards__card");

  it("is the surface colour", () => {
    expect(card().background).toBe("rgb(var(--v-theme-surface))");
  });

  it("has a 1px outline-variant edge and 12px corners", () => {
    expect([card().border, card()["border-radius"]]).toEqual(["1px solid rgb(var(--v-theme-outline-variant))", "12px"]);
  });
});
