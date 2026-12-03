import { describe, expect, it } from "vitest";
import { useSnackbar } from "../../src/components/apps/useSnackbar.js";

// The Apps screens' snackbar (BotApp Center, a table, an app's frame) stays as long as what it says needs: a confirmation
// 3 seconds, one offering Undo 5, as a list's Undo does, and what went wrong, often naming what to do next, 10 (Material
// 3's longest), the same on every one of them.
describe("the Apps screens' snackbar", () => {
  it("stays 3 seconds for a confirmation, 5 with Undo and 10 for what went wrong", () => {
    const { snackbar, notify, timeout } = useSnackbar();
    const seen = [];
    notify("Saved.");
    seen.push(timeout.value);
    notify("Ann Lee is marked obsolete. It's hidden, not deleted.", undefined, { label: "Undo", run: () => {} });
    seen.push(timeout.value);
    notify("That template couldn't be installed.", "error");
    seen.push(timeout.value, snackbar.action);
    expect(seen).toEqual([3000, 5000, 10000, null]);
  });
});
