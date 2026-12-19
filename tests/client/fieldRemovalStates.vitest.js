import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { buttonNamed, rendered, wordsIn } from "./ssrRendered.js";

// Removing a field (D-35), in a table's Fields and in the card the Builder's ask brings to a chat: what the removal
// would change, a field already removed, what removing did, and what it says when its check or the removal failed. The
// field routes are stand-ins: what they answer is set per test. The removal reads what uses the field as it's shown
// (onMounted, as the server render's prefetch).
vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal();
  const onMounted = (hook) => (vue.getCurrentInstance()?.type.__name === "FieldRemoval" && globalThis.__ssrRemoval ? vue.onServerPrefetch(hook) : vue.onMounted(hook));
  return { ...vue, onMounted };
});
const server = vi.hoisted(() => ({ impact: null, removed: null }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    fieldImpact: async () => server.impact(),
    removeField: async () => server.removed()
  }
}));
const { default: FieldRemoval } = await import("../../src/components/apps/FieldRemoval.vue");

const PHONE = { field: { id: "f_phone", label: "Phone", obsolete: false }, table: { label: "Contacts" }, uses: [], calculated: [] };
const failed = () => { throw Object.assign(new Error("Request failed with status 502."), { status: 502 }); };

/** The removal of Phone drawn once its check answered and `steps` (its setup) ran: its words and its buttons. */
async function removal(steps = () => {}) {
  globalThis.__ssrRemoval = true;
  try {
    const { html } = await rendered(FieldRemoval, { fieldId: "f_phone" }, async (setup) => {
      await promiseSteps();
      await steps(setup);
    });
    const [text = ""] = wordsIn(html, /class="field-removal"/u);
    return { text, remove: buttonNamed(html, "Remove everywhere"), keep: buttonNamed(html, "Keep it") };
  } finally {
    delete globalThis.__ssrRemoval;
  }
}

describe("removing a field", () => {
  it("says it couldn't check what uses the field when the check failed, offering no removal", async () => {
    server.impact = failed;
    const { text, remove } = await removal();
    expect([text, remove]).toEqual(["Couldn't check what uses this field. Something went wrong on Mercbot's side. Try again.", null]);
  });

  it("says the field has already been removed, offering no removal", async () => {
    server.impact = () => ({ ...PHONE, field: { ...PHONE.field, obsolete: true } });
    const { text, remove, keep } = await removal();
    expect([text, remove, keep]).toEqual(["Remove Phone from Contacts? This field has already been removed.", null, null]);
  });

  it("says no app uses a field none uses, offering Keep it and Remove everywhere", async () => {
    server.impact = () => PHONE;
    const { text, remove, keep } = await removal();
    expect([text, remove === null, keep === null]).toEqual([
      "Remove Phone from Contacts? No app uses it. The data is kept, and every changed app gets a new version you can restore. Keep it Remove everywhere",
      false,
      false
    ]);
  });

  it("says how many app versions it updated once removed, and that the data is kept", async () => {
    server.impact = () => PHONE;
    server.removed = () => ({ affected: [{ slug: "crm" }, { slug: "shop" }] });
    const { text, remove } = await removal((setup) => setup.remove());
    expect([text, remove]).toEqual(["Remove Phone from Contacts? Removed. Updated 2 app versions. The data is kept.", null]);
  });

  it("says it updated the one app version once removed", async () => {
    server.impact = () => PHONE;
    server.removed = () => ({ affected: [{ slug: "crm" }] });
    const { text } = await removal((setup) => setup.remove());
    expect(text).toBe("Remove Phone from Contacts? Removed. Updated 1 app version. The data is kept.");
  });

  it("says no app used it once removed", async () => {
    server.impact = () => PHONE;
    server.removed = () => ({ affected: [] });
    const { text } = await removal((setup) => setup.remove());
    expect(text).toBe("Remove Phone from Contacts? Removed. No app used it. The data is kept.");
  });

  it("tells its page it's done with what removing did", async () => {
    server.impact = () => PHONE;
    server.removed = () => ({ affected: [{ slug: "crm" }] });
    const done = [];
    const page = bareMount(FieldRemoval, { fieldId: "f_phone", onDone: (result) => done.push(result) });
    await promiseSteps();
    await page.setup.remove();
    expect(done).toEqual([{ affected: [{ slug: "crm" }] }]);
    page.unmount();
  });

  it("says removing didn't work when the removal failed, and still offers it", async () => {
    server.impact = () => PHONE;
    server.removed = failed;
    const { text, remove } = await removal((setup) => setup.remove());
    expect([text.endsWith("Keep it Remove everywhere Removing didn't work. Something went wrong on Mercbot's side. Try again."), remove === null]).toEqual([true, false]);
  });
});
