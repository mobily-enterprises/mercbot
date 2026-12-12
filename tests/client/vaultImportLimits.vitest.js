import { describe, expect, it, vi } from "vitest";
import { ROW_LIMIT } from "../../src/components/mercbot/vaultImport.js";
import { wordsIn, rendered } from "./ssrRendered.js";

// Settings → Vault → Import from a CSV file (MercbotVaultImport.vue): a file with nothing under its first row, or with
// more rows than one import takes (ROW_LIMIT, 5,000), is refused saying why; a file of more than five items previews its
// first five and says how many there are, and of more than five rows it can't import names five and counts the others.
// The file's reading is a stand-in answering the rows the test gives; the dialog shows its content in place.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
const file = vi.hoisted(() => ({ rows: [] }));
vi.mock("../../src/components/mercbot/vaultImport.js", async (importOriginal) => ({ ...(await importOriginal()), readCsvFile: async () => file.rows }));
const { default: MercbotVaultImport } = await import("../../src/components/mercbot/MercbotVaultImport.vue");

/** The dialog once the person chose a file whose rows are `rows`. */
function chosen(rows) {
  file.rows = rows;
  return rendered(MercbotVaultImport, { modelValue: true }, (setup) => setup.choose(new File(["…"], "logins.csv")));
}
const HEADER = ["url", "username", "password"];
const login = (at) => [`https://shop${at}.example`, `user${at}`, `pw-${at}`];
// A row with no password: a login needs one.
const noPassword = (at) => [`https://bad${at}.example`, `user${at}`, ""];
/** What the dialog's alerts say (its fields' empty message areas left out). */
const alerts = (html) => wordsIn(html, /role="alert"/u).filter(Boolean);

describe("a CSV file the import refuses", () => {
  it("says a file with only its first row has no rows under it", async () => {
    const { html, setup } = await chosen([["a"]]);
    expect(alerts(html)).toEqual(["That file has no rows under its first one, which should name the columns."]);
    expect(setup.rows).toEqual([]);
  });

  it("says a file of more than 5,000 rows is to be split", async () => {
    const { html, setup } = await chosen([HEADER, ...Array.from({ length: ROW_LIMIT + 1 }, (_, at) => login(at))]);
    expect(alerts(html)).toEqual(["That file has more than 5,000 rows. Split it into smaller files."]);
    expect(setup.rows).toEqual([]);
  });

  it("takes a file of exactly 5,000 rows", async () => {
    const { html, setup } = await chosen([HEADER, ...Array.from({ length: ROW_LIMIT }, (_, at) => login(at))]);
    expect([alerts(html), setup.rows.length]).toEqual([[], 5000]);
  });
});

describe("a CSV file's preview", () => {
  // Seven logins it can import (rows 2 to 8), then seven with no password it can't (rows 9 to 15).
  const ROWS = [HEADER, ...Array.from({ length: 7 }, (_, at) => login(at + 1)), ...Array.from({ length: 7 }, (_, at) => noPassword(at + 1))];

  it("shows the first five items and says how many there are", async () => {
    const { html } = await chosen(ROWS);
    // Its words as they read, without the spaces the server's render leaves at the sentence's joins.
    expect(wordsIn(html, /class="mb-import__count"/u).map((words) => words.replace(/\s+([;.])/gu, "$1"))).toEqual(["7 items will be added; 7 rows can't be."]);
    expect([...html.matchAll(/<tr[^>]*>\s*<td[^>]*>(\d+)<\/td>/gu)].map(([, row]) => row)).toEqual(["2", "3", "4", "5", "6"]);
    expect(wordsIn(html, /class="mb-import__note"/u)).toEqual(["The first 5 of 7 items. Hidden values are saved as they are in the file."]);
  });

  it("names the first five rows it can't import, and counts the others", async () => {
    const { html } = await chosen(ROWS);
    const why = "A login needs a website and a password.";
    expect(wordsIn(html, /class="v-alert[^"]*mb-import__alert/u)).toEqual([
      [9, 10, 11, 12, 13].map((row) => `Row ${row}: ${why}`).concat("And 2 more rows.").join(" ")
    ]);
  });
});
