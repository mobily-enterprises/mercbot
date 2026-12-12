import { h } from "vue";
import { describe, expect, it, vi } from "vitest";
import { renderedWithPresses } from "./ssrPresses.js";
import { rendered, wordsIn } from "./ssrRendered.js";
import { promiseSteps } from "./settle.js";

// Contact details read from a photo (D-17): the Vault's photo reader (MercbotVaultPhoto.vue) gives the form the fields
// the photo's reading answered, and the contact form (MercbotVaultItemDialog.vue) is filled with them, a country the
// list doesn't name offered too, and says to check each detail before saving. The reading is a stand-in that answers
// the fields below; the photo's own making, the dialog's frame and, for the form, the photo reader are stand-ins: the form
// is given what the photo reader would give it through the listener it hands the reader.
const FIELDS = { fullName: "Ada Lovelace", email: "ada@example.com", city: "London", country: "Uruguay" };
const reading = vi.hoisted(() => ({ photos: [] }));
vi.mock("../../src/components/mercbot/accountApi.js", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, accountApi: { ...real.accountApi, readVaultPhoto: async (photo) => (reading.photos.push(photo), { fields: FIELDS }) } };
});
vi.mock("../../src/components/mercbot/vaultPhoto.js", () => ({ photoFromFile: async () => "photo", photoFrom: async () => "photo" }));
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("../../src/components/mercbot/MercbotDialogFrame.vue", () => ({
  default: { setup: (_props, { slots }) => () => h("div", [slots.default?.(), slots.actions?.()]) }
}));
vi.mock("../../src/components/mercbot/MercbotVaultPhoto.vue", () => ({ default: { name: "MercbotVaultPhoto", emits: ["read"], render: () => null } }));
const { default: MercbotVaultPhoto } = await vi.importActual("../../src/components/mercbot/MercbotVaultPhoto.vue");
const { default: MercbotVaultItemDialog } = await import("../../src/components/mercbot/MercbotVaultItemDialog.vue");

describe("contact details read from a photo", () => {
  it("are given to the form as the photo's reading answered them", async () => {
    const given = [];
    reading.photos = [];
    await rendered(MercbotVaultPhoto, { onRead: (fields) => given.push(fields) }, async (setup) => {
      setup.chooseFile({ target: { files: [new File(["…"], "card.jpg")], value: "card.jpg" } });
      await promiseSteps();
    });
    expect([reading.photos, given]).toEqual([["photo"], [FIELDS]]);
  });

  /** The contact form once a photo's reading filled it: its words and what it drew. */
  const filled = () => renderedWithPresses(MercbotVaultItemDialog, { modelValue: "contact" }, { drive: (state) => state.fillContact(FIELDS) });
  const field = (drawn, label) => drawn.find((each) => each.props?.label === label);

  it("fill the contact form, through the listener it gives the photo reader", async () => {
    const { drawn, setup } = await filled();
    expect(drawn.find((each) => each.name === "MercbotVaultPhoto").given.onRead).toBe(setup.fillContact);
    expect(["Full name", "Email (optional)", "City", "Country"].map((label) => field(drawn, label)?.props.modelValue)).toEqual(["Ada Lovelace", "ada@example.com", "London", "Uruguay"]);
  });

  it("offer the country read among the form's countries when the list doesn't name it", async () => {
    const { items } = field((await filled()).drawn, "Country").props;
    expect([items.length, items.slice(-3)]).toEqual([28, ["United Kingdom", "United States", "Uruguay"]]);
  });

  it("are said to be checked, each detail, before saving", async () => {
    const { html } = await filled();
    expect(wordsIn(html, /class="mb-item__note" role="status"/u)).toEqual(["Filled in from the photo. Check each detail before saving."]);
  });
});
