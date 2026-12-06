import { describe, expect, it, vi } from "vitest";
import { attributes, rendered, textOf } from "./ssrRendered.js";

// The Add account step for an app each person reaches at their own address (D-265, a Vibe64 workspace): its button
// does nothing until the address is given, and says so in the field, rather than leaving the person wondering why
// nothing happened; and its label field, named for what it labels. The window's width is a computer's; v-pending is a
// browser's.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("../../src/components/mercbot/signInReturn.js", () => ({ signInInThisTab: () => false }));
// The connect explainer's dialog renders its content in place, as it does once it's open in a browser.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
const { default: MercbotAddAccount } = await import("../../src/components/mercbot/MercbotAddAccount.vue");
const { default: MercbotConnectExplainer } = await import("../../src/components/mercbot/MercbotConnectExplainer.vue");

const VIBE64 = { id: "vibe64", name: "Vibe64", mcp: { address: { label: "Your Vibe64 workspace's address", example: "https://you.vibe64.example/mcp" } }, accounts: [] };

describe("the Add account step's address", () => {
  it("says the address is missing when it's sent without one, and adds nothing", async () => {
    const added = [];
    const { text } = await rendered(MercbotAddAccount, { plugin: VIBE64, homeName: "Rossi family", onAdd: (event) => added.push(event) }, (setup) => {
      setup.submit();
    });
    expect(added).toEqual([]);
    expect(text).toContain("Give your Vibe64 workspace's address.");
  });

  it("says a refusal of what was sent in the step itself, beside the fields that keep what was typed", async () => {
    const said = "That isn't a Vibe64 address. Give your Vibe64 workspace's address, such as https://you.vibe64.example/mcp.";
    const { html } = await rendered(MercbotAddAccount, { plugin: VIBE64, homeName: "Rossi family", problem: said }, (setup) => {
      setup.address = "https://elsewhere.example";
      setup.label = "Work";
    });
    expect(/<p[^>]*role="alert"[^>]*>([^<]*)<\/p>/u.exec(html)?.[1].trim()).toBe(said);
    expect(html.match(/<input[^>]*>/gu).map((tag) => attributes(tag).value)).toEqual(["https://elsewhere.example", "Work"]);
  });

  it("is said in the connect explainer's own Add account step, from a bot's card", async () => {
    const said = "That isn't a Vibe64 address. Give your Vibe64 workspace's address, such as https://you.vibe64.example/mcp.";
    const { html } = await rendered(MercbotConnectExplainer, { modelValue: true, plugin: VIBE64, botName: "Chef", busy: true, problem: said });
    expect(/<form class="mb-add-account[^"]*"[\s\S]*?<p[^>]*role="alert"[^>]*>([^<]*)<\/p>/u.exec(html)?.[1].trim()).toBe(said);
  });

  it("adds the account with the address given", async () => {
    const added = [];
    await rendered(MercbotAddAccount, { plugin: VIBE64, homeName: "Rossi family", onAdd: (event) => added.push(event) }, (setup) => {
      setup.address = " https://pat.vibe64.example ";
      setup.label = "Work";
      setup.submit();
    });
    expect(added).toEqual([{ label: "Work", address: "https://pat.vibe64.example" }]);
  });
});

describe("the Add account step of an app that asks no address", () => {
  it("adds the account with its label alone, and no address", async () => {
    const added = [];
    await rendered(MercbotAddAccount, { plugin: { id: "google-drive", name: "Google Drive", accounts: [] }, homeName: "Rossi family", onAdd: (event) => added.push(event) }, (setup) => {
      setup.label = " Work ";
      setup.submit();
    });
    expect(added).toStrictEqual([{ label: "Work" }]);
  });
});

/**
 * The accessible name of the input whose opening tag matches `pattern`, as a browser computes it: the words of the
 * elements its aria-labelledby names, else its aria-label, else its <label for>.
 */
function accessibleName(html, pattern) {
  const input = attributes(html.match(/<input[^>]*>/gu).find((tag) => pattern.test(tag)));
  const wordsOf = (id) => textOf(new RegExp(`<(\\w+)[^>]*\\sid="${id}"[^>]*>([\\s\\S]*?)</\\1>`, "u").exec(html)?.[2]);
  if (input["aria-labelledby"]) return input["aria-labelledby"].split(" ").map(wordsOf).join(" ");
  return input["aria-label"] ?? textOf(new RegExp(`<label[^>]*\\sfor="${input.id}"[^>]*>([\\s\\S]*?)</label>`, "u").exec(html)?.[1]);
}

describe("the Add account step's label", () => {
  it("is named, as it shows, for the new account it labels", async () => {
    const { html, text } = await rendered(MercbotAddAccount, { plugin: { id: "google-drive", name: "Google Drive", accounts: [] }, homeName: "Rossi family" });
    expect(accessibleName(html, /placeholder="e\.g\. Work"/u)).toBe("Label for the new account (optional)");
    expect(text).toContain("Label for the new account (optional)");
  });
});
