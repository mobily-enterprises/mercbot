import { describe, expect, it, vi } from "vitest";
import { attributes, buttonNamed, rendered, textOf } from "./ssrRendered.js";

// The Vault's controls as a screen reader finds them: Import from a CSV file's "The rows are" choice (MercbotVaultImport.vue)
// is a group named "What the rows are" whose chosen kind is pressed and the others not, as the toggle shows it; and the
// contact form's camera (MercbotVaultPhoto.vue), while its view shows, is a group named "Camera" holding its Cancel and
// Take photo, so its Cancel is told from the form's own. The file's reading is a stand-in; the dialog shows in place.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("../../src/components/mercbot/vaultImport.js", async (importOriginal) => ({
  ...(await importOriginal()),
  readCsvFile: async () => [["url", "username", "password"], ["https://shop.example", "me", "pw"]]
}));
const { default: MercbotVaultImport } = await import("../../src/components/mercbot/MercbotVaultImport.vue");
const { default: MercbotVaultPhoto } = await import("../../src/components/mercbot/MercbotVaultPhoto.vue");

/** The HTML inside the first div that is a group named `name`, to its own closing tag, or "". */
function groupIn(html, name) {
  const opening = [...html.matchAll(/<div\b[^>]*>/gu)].find(([tag]) => {
    const found = attributes(tag);
    return found.role === "group" && found["aria-label"] === name;
  });
  if (!opening) return "";
  const start = opening.index + opening[0].length;
  const tags = /<(\/?)div\b[^>]*>/gu;
  tags.lastIndex = start;
  let depth = 1;
  for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
    depth += tag[1] ? -1 : 1;
    if (!depth) return html.slice(start, tag.index);
  }
  return html.slice(start);
}

describe("Import from a CSV file's choice of what the rows are", () => {
  it("is a group whose chosen kind, Logins for a file of logins, is pressed and the others not", async () => {
    const { html } = await rendered(MercbotVaultImport, { modelValue: true }, (setup) => setup.choose(new File(["…"], "logins.csv")));
    const kinds = groupIn(html, "What the rows are");
    expect(["Logins", "Cards", "Contact info"].map((title) => buttonNamed(kinds, title)?.["aria-pressed"])).toEqual(["true", "false", "false"]);
  });
});

describe("the contact form's camera", () => {
  it("is a group named Camera holding its Cancel and Take photo while its view shows", async () => {
    const { html } = await rendered(MercbotVaultPhoto, {}, (setup) => {
      setup.camera = true;
    });
    const camera = groupIn(html, "Camera");
    expect([...camera.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/gu)].map(([, words]) => textOf(words))).toEqual(["Cancel", "Take photo"]);
  });
});
