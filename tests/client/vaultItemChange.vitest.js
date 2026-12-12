import { h } from "vue";
import { describe, expect, it, vi } from "vitest";
import { elements, wordsIn } from "./ssrRendered.js";
import { renderedWithPresses } from "./ssrPresses.js";

// Changing a saved Vault item (MercbotVaultItemDialog.vue, D-17, D-263): the dialog is named for the item, Save says it
// saves changes, a hidden field (a password, a card's number and code) starts empty, saying an empty one keeps the saved
// one, and Save may be taken with it left empty: the check fills it with a stand-in that passes, which is never sent.
// The dialog's frame shows its title and body in place; how the item is saved is the test's, noting what it's given.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("../../src/components/mercbot/MercbotDialogFrame.vue", () => ({
  default: {
    props: { title: { type: String, default: "" } },
    setup: (props, { slots }) => () => h("div", [h("h2", { class: "frame-title" }, props.title), slots.default?.(), slots.actions?.()])
  }
}));
vi.mock("../../src/components/mercbot/MercbotVaultPhoto.vue", () => ({ default: { render: () => null } }));
const { default: MercbotVaultItemDialog } = await import("../../src/components/mercbot/MercbotVaultItemDialog.vue");

const SHOP = { id: "3", kind: "login", label: "Shop", data: { website: "shop.example", username: "bea" } };
const CARD = { id: "4", kind: "card", label: "Visa ending 4242", data: { number: "•••• 4242", expiry: "12/28", name: "Bea Rossi", nickname: "Visa" } };

let saved = [];
/** The dialog changing `item` (a new one with null), its title, Save's words and each field's label and placeholder. */
async function changing(kind, item) {
  const { html, setup, drawn } = await renderedWithPresses(MercbotVaultItemDialog, { modelValue: kind, item, submit: async (...given) => { saved.push(given); return item; } });
  const fields = drawn.filter((each) => ["VTextField", "VTextarea"].includes(each.name)).map((each) => [each.props.label, each.props.placeholder ?? ""]);
  return { html, setup, fields, title: wordsIn(html, /class="frame-title"/u)[0], save: drawn.find((each) => each.name === "MercbotPill" && each.given.type === "submit")?.words };
}

describe("changing a saved login", () => {
  it("is named for the item, and its Save says it saves changes", async () => {
    const { title, save } = await changing("login", SHOP);
    expect([title, save]).toEqual(["Change Shop", "Save changes"]);
  });

  it("starts with its password empty, saying an empty one keeps the saved one", async () => {
    const { setup, fields } = await changing("login", SHOP);
    expect(setup.form).toEqual({ website: "shop.example", username: "bea", password: "", notes: "" });
    expect(fields).toEqual([
      ["Website", "example.com"], ["Username or email (optional)", ""], ["Password", "Leave empty to keep the saved one"], ["Notes (optional)", "Leave empty to keep the saved one"]
    ]);
  });

  it("may be saved with its password left empty, which is sent empty, never the check's stand-in", async () => {
    saved = [];
    const { setup, html } = await changing("login", SHOP);
    expect([setup.valid, setup.missing, elements(html, /type="submit"/u).map((button) => "disabled" in button)]).toEqual([true, "", [false]]);
    await setup.save();
    expect(saved).toEqual([["login", { website: "shop.example", username: "bea", password: "", notes: "" }, SHOP]]);
  });
});

describe("changing a saved card", () => {
  it("starts with its number empty, never the saved number's shown form", async () => {
    const { setup, fields } = await changing("card", CARD);
    expect([setup.form.number, setup.form.expiry, setup.form.name]).toEqual(["", "12/28", "Bea Rossi"]);
    expect(fields.slice(0, 3)).toEqual([["Card number", "Leave empty to keep the saved one"], ["Expiry", "MM/YY"], ["Security code (optional)", "Leave empty to keep the saved one"]]);
  });

  it("may be saved with its number left empty", async () => {
    saved = [];
    const { setup, title, save } = await changing("card", CARD);
    expect([title, save, setup.valid]).toEqual(["Change Visa ending 4242", "Save changes", true]);
    await setup.save();
    expect(saved.map(([kind, data]) => [kind, data.number, data.code])).toEqual([["card", "", ""]]);
  });
});

describe("a new login, beside one being changed", () => {
  it("is named New login, saves as Save login, and may not be saved without its password", async () => {
    const { title, save, setup, fields } = await changing("login", null);
    expect([title, save, setup.valid, fields[2]]).toEqual(["New login", "Save login", false, ["Password", ""]]);
  });
});
