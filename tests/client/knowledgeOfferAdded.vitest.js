import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// The card offering files dropped on a bot as its knowledge says they were added only when they were: when every file
// was, it says so and closes; when some were, it says how many and stays, with the refusal said, offering only the files
// left; when none was, only the refusal is said. useBotKnowledge's addFiles, which answers how many of the files it's
// given it added, is a stand-in refusing the files named in `refused` and noting the files it was given.
// The dialog is drawn in place, as it is once open in a browser.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
const added = vi.hoisted(() => ({ refused: [], given: [] }));
vi.mock("../../src/components/mercbot/useBotKnowledge.js", async () => {
  const { ref } = await import("vue");
  return {
    useBotKnowledge: () => ({
      adding: ref(""),
      addFiles: async (files) => {
        added.given.push(...files.map((file) => file.name));
        return files.filter((file) => !added.refused.includes(file.name)).length;
      }
    })
  };
});
const { default: MercbotKnowledgeOfferCard } = await import("../../src/components/mercbot/MercbotKnowledgeOfferCard.vue");

const offer = { bot: { id: "7", name: "Penny" }, files: [{ name: "prices.pdf" }, { name: "menu.pdf" }] };

/** The card drawn after `drive`, with all but the first `count` files refused; what it emitted is in `said`. */
async function card(count, drive) {
  Object.assign(added, { refused: offer.files.slice(count).map((file) => file.name), given: [] });
  const said = [];
  const { html } = await rendered(MercbotKnowledgeOfferCard, {
    open: true,
    offer,
    onNotify: (words) => said.push(["notify", words]),
    onClose: () => said.push(["close"])
  }, drive, { quiet: true });
  return { said, listed: [...html.matchAll(/<li[^>]*>([^<]*)<\/li>/gu)].map(([, name]) => name) };
}

/** What the card said once Add was pressed, all but the first `count` files refused. */
const pressAdd = async (count) => (await card(count, (setup) => setup.add())).said;

describe("adding dropped files to a bot's knowledge", () => {
  it("says they were added and closes when every file was", async () => {
    expect(await pressAdd(2)).toEqual([["notify", "Added to Penny's knowledge"], ["close"]]);
  });

  it("says how many were added and stays open when only some were", async () => {
    expect(await pressAdd(1)).toEqual([["notify", "Added 1 of 2 to Penny's knowledge"]]);
  });

  it("says nothing was added, and stays open, when none was", async () => {
    expect(await pressAdd(0)).toEqual([]);
  });

  // Pressed again after some were added, Add sends only the files left, so none is added to the bot's knowledge twice.
  it("lists only the files left once some were added", async () => {
    expect((await card(1, (setup) => setup.add())).listed).toEqual(["menu.pdf"]);
  });

  it("adds only the files left when Add is pressed again", async () => {
    const { said } = await card(1, async (setup) => {
      await setup.add();
      added.refused = [];
      await setup.add();
    });
    expect([added.given, said]).toEqual([
      ["prices.pdf", "menu.pdf", "menu.pdf"],
      [["notify", "Added 1 of 2 to Penny's knowledge"], ["notify", "Added to Penny's knowledge"], ["close"]]
    ]);
  });

  // A second press while the first is still adding (a key held, a double tap) adds nothing more.
  it("adds each file once when Add is pressed again while it's still adding", async () => {
    const { said } = await card(2, (setup) => Promise.all([setup.add(), setup.add()]));
    expect([added.given, said]).toEqual([["prices.pdf", "menu.pdf"], [["notify", "Added to Penny's knowledge"], ["close"]]]);
  });
});
