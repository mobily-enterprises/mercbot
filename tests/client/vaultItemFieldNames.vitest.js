import { h } from "vue";
import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// A Vault item's hidden fields with an eye button in their box (MercbotVaultItemDialog.vue): the field is named by its
// own label alone (Vuetify's, by its `for`), never with the button's words ("Value Show the value"), and the button keeps
// its own name. The
// dialog's frame shows its body in place.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("../../src/components/mercbot/MercbotDialogFrame.vue", () => ({
  default: { setup: (_props, { slots }) => () => h("div", [slots.default?.(), slots.actions?.()]) }
}));
const { default: MercbotVaultItemDialog } = await import("../../src/components/mercbot/MercbotVaultItemDialog.vue");

/** Each field's name (its label's words, by the label's `for`) by its autocomplete, and each eye button's name. */
async function names(kind) {
  const { html } = await rendered(MercbotVaultItemDialog, { modelValue: kind });
  const labels = Object.fromEntries([...html.matchAll(/<label[^>]*for="([^"]+)"[^>]*>([\s\S]*?)<\/label>/gu)].map(([, id, words]) => [id, words.replace(/<[^>]*>/gu, "").trim()]));
  const inputs = Object.fromEntries([...html.matchAll(/<input[^>]*>/gu)].map(([tag]) => [
    /autocomplete="([^"]*)"/u.exec(tag)?.[1] ?? "", labels[/id="([^"]*)"/u.exec(tag)?.[1]] ?? null
  ]));
  const eyes = [...html.matchAll(/<button[^>]*aria-label="((?:Show|Hide) the [^"]*)"/gu)].map(([, name]) => name);
  return { inputs, eyes };
}

describe("a Vault item's hidden fields", () => {
  it("name a secret's value Value, and its eye button Show the value", async () => {
    const { inputs, eyes } = await names("secret");
    expect([inputs.off, eyes]).toEqual(["Value", ["Show the value"]]);
  });

  it("name a card's security code Security code (optional), and its eye button Show the code", async () => {
    const { inputs, eyes } = await names("card");
    expect([inputs["cc-csc"], eyes]).toEqual(["Security code (optional)", ["Show the code"]]);
  });
});
