import { h } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rendered, textOf } from "./ssrRendered.js";

// A Vault item's dialog (MercbotVaultItemDialog.vue, D-263): once something is typed, a Save it can't take yet says why,
// in the rules the server checks (shared/vault.js), never a disabled Save alone; and what was typed, a password among
// it, is let go once the dialog has finished closing, unless it opened again meanwhile. The dialog's frame shows its
// body in place and lets the test end its closing animation (`after-leave`).
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
const frame = vi.hoisted(() => ({ afterLeave: null, afterEnter: null }));
vi.mock("../../src/components/mercbot/MercbotDialogFrame.vue", () => ({
  default: {
    emits: ["after-leave", "after-enter"],
    setup: (_props, { slots, emit }) => {
      frame.afterLeave = () => emit("after-leave");
      frame.afterEnter = () => emit("after-enter");
      return () => h("div", [slots.default?.(), slots.actions?.()]);
    }
  }
}));
vi.mock("../../src/components/mercbot/MercbotVaultPhoto.vue", () => ({ default: { render: () => null } }));
const { default: MercbotVaultItemDialog } = await import("../../src/components/mercbot/MercbotVaultItemDialog.vue");

afterEach(() => {
  frame.afterLeave = null;
  frame.afterEnter = null;
});

/** What the dialog says under its fields about why Save can't be taken: what's missing, or the save's failure. */
const said = (html) => [...html.matchAll(/<p class="mb-item__(?:missing|error)"[^>]*>([\s\S]*?)<\/p>/gu)].map(([, words]) => textOf(words));

describe("a Vault item's dialog, Save it can't take yet", () => {
  it("says nothing before anything is typed", async () => {
    const { html } = await rendered(MercbotVaultItemDialog, { modelValue: "card" });
    expect(said(html)).toEqual([]);
  });

  it("says why once something is typed, in the rules the server checks", async () => {
    const card = await rendered(MercbotVaultItemDialog, { modelValue: "card" }, (setup) => {
      setup.form.number = "4242 4242 4242 4241";
    });
    expect(said(card.html)).toEqual(["That card number isn't valid."]);
    const expiry = await rendered(MercbotVaultItemDialog, { modelValue: "card" }, (setup) => {
      setup.form.number = "4242 4242 4242 4242";
      setup.form.expiry = "2028-01";
    });
    expect(said(expiry.html)).toEqual(["Give the expiry as MM/YY."]);
    const login = await rendered(MercbotVaultItemDialog, { modelValue: "login" }, (setup) => {
      setup.form.website = "bank.example";
    });
    expect(said(login.html)).toEqual(["A login needs a website and a password."]);
  });

  it("says nothing once what's typed can be saved", async () => {
    const { html } = await rendered(MercbotVaultItemDialog, { modelValue: "login" }, (setup) => {
      Object.assign(setup.form, { website: "bank.example", password: "Bank-secret-1" });
    });
    expect(said(html)).toEqual([]);
  });
});

describe("a Vault item's dialog as it closes", () => {
  it("lets go of what was typed once it has finished closing", async () => {
    const { setup } = await rendered(MercbotVaultItemDialog, { modelValue: "" }, (state) => {
      // What the person typed before closing it, still shown while it closes.
      state.form = { website: "bank.example", username: "pat", password: "Bank-secret-1", notes: "" };
    });
    expect(setup.form.password, "kept while it closes, so its look doesn't change").toBe("Bank-secret-1");
    frame.afterLeave();
    expect(Object.values(setup.form).filter(Boolean)).toEqual([]);
  });

  it("keeps the form of a dialog opened again before the last one finished closing", async () => {
    const { setup } = await rendered(MercbotVaultItemDialog, { modelValue: "secret" }, (state) => {
      state.form.value = "Purple-Llama-9";
    });
    frame.afterLeave();
    expect(setup.form.value).toBe("Purple-Llama-9");
  });
});

// A new item's dialog starts in its first field once it has come in, so a person adding one from the keyboard types
// straight away; one who went to another field first keeps it (Vuetify's autofocus took it later, whatever had it, so
// what was being typed went into the first field). There's no DOM here: the page's focus is a stand-in document's, and
// the fields are stand-ins that take it.
describe("a Vault item's dialog as it comes in", () => {
  const page = { activeElement: null };
  /** A stand-in field; `inForm` if it's one of the dialog's fields. */
  const field = (name, { inForm = true } = {}) => ({
    name,
    focus() { page.activeElement = this; },
    closest: (selector) => (inForm && selector === ".mb-item__fields" ? { name: "fields" } : null)
  });
  /** The dialog for `kind` (changing `item` if given), come in with the focus on `focused`; where the focus is then. */
  async function comeIn(kind, focused, item = null) {
    const { setup } = await rendered(MercbotVaultItemDialog, { modelValue: kind, item });
    setup.firstField = field("first field");
    vi.stubGlobal("document", page);
    page.activeElement = focused;
    frame.afterEnter();
    return page.activeElement?.name;
  }

  it("puts the focus in a new login's, secret's or card's first field", async () => {
    for (const kind of ["login", "secret", "card"]) expect(await comeIn(kind, field("dialog's frame", { inForm: false }))).toBe("first field");
  });

  it("leaves the focus in the field the person went to before it came in", async () => {
    expect(await comeIn("login", field("Username"))).toBe("Username");
  });

  it("leaves the focus where it is when an item is changed", async () => {
    const item = { id: "1", kind: "login", label: "bank.example", data: { website: "bank.example", username: "ada" } };
    expect(await comeIn("login", field("dialog's frame", { inForm: false }), item)).toBe("dialog's frame");
  });
});
