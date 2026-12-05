import { h } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// A Vault item's dialog (MercbotVaultItemDialog.vue, D-263): once something is typed, a Save it can't take yet says why,
// in the rules the server checks (shared/vault.js), never a disabled Save alone; and what was typed, a password among
// it, is let go once the dialog has finished closing, unless it opened again meanwhile. The dialog's frame shows its
// body in place and lets the test end its closing animation (`after-leave`).
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
const frame = vi.hoisted(() => ({ afterLeave: null }));
vi.mock("../../src/components/mercbot/MercbotDialogFrame.vue", () => ({
  default: {
    emits: ["after-leave"],
    setup: (_props, { slots, emit }) => {
      frame.afterLeave = () => emit("after-leave");
      return () => h("div", [slots.default?.(), slots.actions?.()]);
    }
  }
}));
vi.mock("../../src/components/mercbot/MercbotVaultPhoto.vue", () => ({ default: { render: () => null } }));
const { default: MercbotVaultItemDialog } = await import("../../src/components/mercbot/MercbotVaultItemDialog.vue");

afterEach(() => {
  frame.afterLeave = null;
});

describe("a Vault item's dialog, Save it can't take yet", () => {
  it("says nothing before anything is typed", async () => {
    const { text } = await rendered(MercbotVaultItemDialog, { modelValue: "card" });
    expect(text).not.toContain("That card number isn't valid.");
  });

  it("says why once something is typed, in the rules the server checks", async () => {
    const card = await rendered(MercbotVaultItemDialog, { modelValue: "card" }, (setup) => {
      setup.form.number = "4242 4242 4242 4241";
    });
    expect(card.text).toContain("That card number isn't valid.");
    const expiry = await rendered(MercbotVaultItemDialog, { modelValue: "card" }, (setup) => {
      setup.form.number = "4242 4242 4242 4242";
      setup.form.expiry = "2028-01";
    });
    expect(expiry.text).toContain("Give the expiry as MM/YY.");
    const login = await rendered(MercbotVaultItemDialog, { modelValue: "login" }, (setup) => {
      setup.form.website = "bank.example";
    });
    expect(login.text).toContain("A login needs a website and a password.");
  });

  it("says nothing once what's typed can be saved", async () => {
    const { text } = await rendered(MercbotVaultItemDialog, { modelValue: "login" }, (setup) => {
      Object.assign(setup.form, { website: "bank.example", password: "Bank-secret-1" });
    });
    expect(text).not.toContain("A login needs");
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
