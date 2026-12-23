import { effectScope, nextTick } from "vue";
import { describe, expect, it, vi } from "vitest";

// Point and ask (D-41) has a way out from the keyboard (UX pass): Escape stops pointing, as the button does, and the
// page hears keys only while pointing.
vi.mock("@/browser.js", () => ({ closestElement: () => null }));
const { usePointAndAsk } = await import("../../src/components/apps/usePointAndAsk.js");

describe("Point and ask", () => {
  it("hears no keys before pointing", () => {
    const listeners = new Map();
    vi.stubGlobal("window", { addEventListener: (type, listener) => listeners.set(type, listener), removeEventListener: () => {} });
    const scope = effectScope();
    scope.run(() => usePointAndAsk(() => {}));
    expect([...listeners.keys()]).toEqual([]);
    scope.stop();
    vi.unstubAllGlobals();
  });

  it("stops on Escape, and hears keys no more", async () => {
    const listeners = new Map();
    vi.stubGlobal("window", {
      addEventListener: (type, listener) => listeners.set(type, listener),
      removeEventListener: (type, listener) => listeners.get(type) === listener && listeners.delete(type)
    });
    const scope = effectScope();
    const { pointing, point } = scope.run(() => usePointAndAsk(() => {}));
    point(true);
    await nextTick();
    const prevented = vi.fn();
    listeners.get("keydown")({ key: "Escape", preventDefault: prevented });
    expect(pointing.value).toBe(false);
    expect(prevented).toHaveBeenCalled();
    await nextTick();
    expect(listeners.has("keydown")).toBe(false);
    scope.stop();
    vi.unstubAllGlobals();
  });
});
