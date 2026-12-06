import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// An Email account's Test results as a screen reader reads them (MercbotCredentialsForm.vue): each step's outcome is
// words in the list item itself, "Done:" or "Failed:" before what the step said, never only a label on the item over
// words hidden from it, which a screen reader reading the list may pass over. The route is never called here.
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ pluginsApi: {} }));
const { default: MercbotCredentialsForm } = await import("../../src/components/mercbot/MercbotCredentialsForm.vue");

const EMAIL = {
  id: "email",
  name: "Email (any provider)",
  credentials: { help: "", test: true, fields: [{ id: "address", label: "Email address" }, { id: "password", label: "App password", secret: true }] }
};

describe("an Email account's Test results", () => {
  it("say each step's outcome in words a screen reader reads, in the list item itself", async () => {
    const steps = [{ id: "read", ok: true, words: "Signed in to read." }, { id: "send", ok: false, words: "smtp.gmail.com wants an app password." }];
    const { html } = await rendered(MercbotCredentialsForm, { plugin: EMAIL, account: { id: "4" } }, (setup) => {
      setup.tested = { ok: false, steps };
    });
    const items = [...html.matchAll(/<li([^>]*)>([\s\S]*?)<\/li>/gu)].map(([, opening, inside]) => ({
      label: / aria-label="/u.test(opening),
      read: [...inside.matchAll(/<span(?![^>]*aria-hidden="true")[^>]*>([^<]*)<\/span>/gu)].map(([, words]) => words.trim()).filter(Boolean)
    }));
    expect(items).toEqual([
      { label: false, read: ["Done: Signed in to read."] },
      { label: false, read: ["Failed: smtp.gmail.com wants an app password."] }
    ]);
  });
});
