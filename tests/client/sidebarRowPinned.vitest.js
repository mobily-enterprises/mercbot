import { describe, expect, it } from "vitest";
import { elements, rendered } from "./ssrRendered.js";

// A sidebar row (MercbotSidebarRow.vue) that's pinned (the home's everyone chat, D-135, or a chat the person pinned,
// D-189) shows a pin mark, which is drawn only; a screen reader hears "Pinned" at the end of the row's description,
// after its tip. Any other row's description is its tip, its title, alone.
const MercbotSidebarRow = (await import("../../src/components/mercbot/MercbotSidebarRow.vue")).default;

/** The row's button: its name, its description as aria-description gives it, and its title. */
async function row(props) {
  const [button] = elements((await rendered(MercbotSidebarRow, { label: "Rossi family", name: "Rossi family", ...props })).html, /class="mb-row\b/u);
  return [button["aria-label"], button["aria-description"] ?? null, button.title ?? null];
}

describe("a sidebar row's description", () => {
  it("ends with Pinned, after its tip, when the row is pinned", async () => {
    expect(await row({ pinned: true, tip: "Rossi family\nBen: Dinner at 8?" })).toEqual(["Rossi family", "Rossi family\nBen: Dinner at 8?\nPinned", "Rossi family\nBen: Dinner at 8?"]);
  });

  it("is Pinned alone for a pinned row with no tip", async () => {
    expect(await row({ pinned: true })).toEqual(["Rossi family", "Pinned", null]);
  });

  it("is its tip alone when the row isn't pinned", async () => {
    expect(await row({ tip: "Rossi family" })).toEqual(["Rossi family", null, "Rossi family"]);
  });
});
