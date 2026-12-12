import { describe, expect, it } from "vitest";
import { mainButtonIndex } from "../../src/components/apps/appDialogs.js";

// A form's main action in a dialog that fills a phone's screen (D-167) goes to the dialog's top bar: its primary button,
// else its first. One that asks first keeps its place, where it asks, and so does anything that isn't a plain button.
const button = (label, extra = {}) => ({ type: "button", label, do: [{ notify: label }], ...extra });

describe("a form's main button for a full-screen dialog's top bar", () => {
  it("is its primary button", () => {
    expect(mainButtonIndex({ buttons: [button("Later"), button("Add", { emphasis: "primary" })] })).toBe(1);
  });

  it("is its first button when none is primary", () => {
    expect(mainButtonIndex({ buttons: [button("Add"), button("Later")] })).toBe(0);
  });

  it("is none when that button asks first", () => {
    expect(mainButtonIndex({ buttons: [button("Delete", { emphasis: "primary", confirm: "Delete this item?" }), button("Later")] })).toBe(-1);
  });

  it("is none when that part isn't a button", () => {
    expect(mainButtonIndex({ buttons: [{ type: "text", text: "Prices include VAT" }, button("Later")] })).toBe(-1);
  });

  it("is none when the form has no buttons", () => {
    expect([mainButtonIndex({ buttons: [] }), mainButtonIndex({}), mainButtonIndex(null)]).toEqual([-1, -1, -1]);
  });
});
