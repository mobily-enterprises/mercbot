import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { rendered, wordsIn } from "./ssrRendered.js";

// What a person reads at the moment of connecting an account (D-111): it is the home's, so everyone in the home, named,
// and their bots will use it, and a private account belongs in a home of the person's own. Said the same in the Add
// account step (Connect apps, and a bot's card through the connect explainer) and in an app's credentials form (an Email
// account, CalDAV, Sedna...). A person's own app (D-288) acts only as them, so it says that instead. The apps are their
// own plugin.json; the dialog renders in place, as it does once it's open in a browser; v-pending is a browser's. A
// drive's account reaches every file in it, so Google Drive and OneDrive say that, and that a private drive belongs in a
// home of one's own.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("../../src/components/mercbot/signInReturn.js", () => ({ signInInThisTab: () => false }));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ pluginsApi: {} }));
const { default: MercbotAddAccount } = await import("../../src/components/mercbot/MercbotAddAccount.vue");
const { default: MercbotConnectExplainer } = await import("../../src/components/mercbot/MercbotConnectExplainer.vue");
const { default: MercbotCredentialsForm } = await import("../../src/components/mercbot/MercbotCredentialsForm.vue");

const app = (id) => ({ id, accounts: [], ...JSON.parse(readFileSync(new URL(`../../plugins/${id}/plugin.json`, import.meta.url), "utf8")) });
/** The paragraphs that say who will use the account. */
const whoUses = (html) => wordsIn(html, /^<p\b/u).filter((words) => /^(Everyone in|Only you)\b/u.test(words));

describe("connecting an account says it is the home's", () => {
  it("in the Add account step, naming the home", async () => {
    const { html } = await rendered(MercbotAddAccount, { plugin: app("google-calendar"), homeName: "Rossi family" });
    expect(whoUses(html)).toEqual(["Everyone in Rossi family, and their bots, can use the account you connect. Keep a private account in a home of your own."]);
  });

  it("for Google Drive, that they reach every file in the Drive, not just Mercbot's folder", async () => {
    const { html } = await rendered(MercbotAddAccount, { plugin: app("google-drive"), homeName: "Rossi family" });
    expect(whoUses(html)).toEqual(["Everyone in Rossi family, and their bots, can find, read and change files anywhere in this Drive, not just Mercbot's folder. Keep a private Drive in a home of your own."]);
  });

  it("for OneDrive, that they reach every file in the OneDrive", async () => {
    const { html } = await rendered(MercbotAddAccount, { plugin: app("onedrive"), homeName: "Rossi family" });
    expect(whoUses(html)).toEqual(["Everyone in Rossi family, and their bots, can find, read and change files anywhere in this OneDrive. Keep a private OneDrive in a home of your own."]);
  });

  it("in the connect explainer from a bot's card, for a mailbox", async () => {
    const { html } = await rendered(MercbotConnectExplainer, { modelValue: true, plugin: app("gmail"), botName: "Chef", homeName: "Rossi family" });
    expect(whoUses(html)).toEqual(["Everyone in Rossi family, and their bots, can read and send from the account you connect. Keep a private account in a home of your own."]);
  });

  it("in an app's credentials form, before they're saved", async () => {
    const { html } = await rendered(MercbotCredentialsForm, { plugin: app("email"), account: { id: "4" }, homeName: "Rossi family" });
    expect(whoUses(html)).toEqual(["Everyone in Rossi family, and their bots, can read and send from the account you connect. Keep a private account in a home of your own."]);
  });

  it("but a person's own app's Add account step says it acts only as them", async () => {
    const { html } = await rendered(MercbotAddAccount, { plugin: app("compas"), homeName: "Rossi family" });
    expect(whoUses(html)).toEqual(["Only you, and your bots, will use the account you connect: it acts as you."]);
  });
});
