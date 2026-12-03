import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { createTableCatalog } from "../../packages/apps/src/server/tableCatalog.js";
import { LIBRARY } from "../../packages/bots/src/server/templates.js";

// A bot template's own tables keep the rules its instructions give, in the home's data and not only in what the bot
// remembers to check (D-130, D-140): made as adding the bot makes them, a second row the template says there's one of is
// refused with words the bot or the person can act on, whoever writes it.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

/** A home with the tables `slug`'s template declares, made as adding its bot makes them (botTemplates.js templateTables). */
async function homeWith(context, slug) {
  const home = await appsHome(context, { slug: `bot-tables-${slug}`.slice(0, 40) });
  const { registry, gate } = appsParts(home);
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Tester" }, { kind: "data" });
  const catalog = createTableCatalog({ registry, gate });
  for (const table of LIBRARY.get(slug).tables) {
    if (typeof table === "string") await catalog.ensureTable(ctx, table);
    else await catalog.ensureOwnTable(ctx, table);
  }
  return { gate, ctx, registry, home };
}

test("Wayfarer's Prospects table keeps one row per company: a second for the same company is refused", async (context) => {
  const { gate, ctx } = await homeWith(context, "prospect-research");
  const acme = await gate.create(ctx, "organisations", { name: "Acme" });
  const other = await gate.create(ctx, "organisations", { name: "Other Ltd" });
  await gate.create(ctx, "prospects", { organisation: acme.id, status: "New" });
  await assert.rejects(gate.create(ctx, "prospects", { organisation: acme.id, status: "Do not contact" }), {
    status: 409,
    code: "apps_link_unique_taken",
    message: "Company: that record already has one, and it can have only one."
  });
  await gate.create(ctx, "prospects", { organisation: other.id, status: "New" });
});

test("the Mentions log keeps one row per link: the same mention found again is refused, whatever its case", async (context) => {
  const { gate, ctx } = await homeWith(context, "brand-mention-digest");
  await gate.create(ctx, "mentions", { summary: "Loved the coffee", link: "https://example.com/reviews/1" });
  await assert.rejects(gate.create(ctx, "mentions", { summary: "Loved the coffee, again", link: "https://EXAMPLE.com/reviews/1" }), {
    status: 409,
    code: "apps_value_unique_taken",
    message: "Link: another record already has that, and each record's must be different."
  });
  // A mention with no link (a word of mouth one) doesn't hold a link, so many can be without one.
  await gate.create(ctx, "mentions", { summary: "Heard at the market" });
  await gate.create(ctx, "mentions", { summary: "Heard at school" });
});

test("Sieve's Triage suggestions keep one row per issue: a second suggestion for the same issue's link is refused", async (context) => {
  const { gate, ctx } = await homeWith(context, "bug-triage-helper");
  await gate.create(ctx, "triage_suggestions", { title: "Crash on save", repository: "acme/web", number: 412, link: "https://github.com/acme/web/issues/412", status: "Waiting" });
  await assert.rejects(gate.create(ctx, "triage_suggestions", { title: "Crash on save", repository: "acme/web", number: 412, link: "https://github.com/acme/web/issues/412", status: "Waiting" }), {
    status: 409,
    code: "apps_value_unique_taken",
    message: "Link: another record already has that, and each record's must be different."
  });
  await gate.create(ctx, "triage_suggestions", { title: "Typo in footer", repository: "acme/web", number: 413, link: "https://github.com/acme/web/issues/413", status: "Waiting" });
});

test("Kindly's Reviews table keeps one row per review: the same review's link found again is refused", async (context) => {
  const { gate, ctx } = await homeWith(context, "review-replies");
  await gate.create(ctx, "reviews", { summary: "Great coffee, slow service", site: "Google", link: "https://maps.example.com/review/77", rating: 4, reply_status: "New" });
  await assert.rejects(gate.create(ctx, "reviews", { summary: "Great coffee, slow service", site: "Google", link: "https://maps.example.com/review/77", rating: 4, reply_status: "New" }), {
    status: 409,
    code: "apps_value_unique_taken",
    message: "Link: another record already has that, and each record's must be different."
  });
  // A review copied in by hand without a link holds none, so several can be without one.
  await gate.create(ctx, "reviews", { summary: "Told us at the till", reply_status: "No reply" });
  await gate.create(ctx, "reviews", { summary: "Mentioned in a letter", reply_status: "No reply" });
});

test("Shortlist's Candidates link each to its role in Job openings, with the day they applied and of their next step", async (context) => {
  const { gate, ctx, registry, home } = await homeWith(context, "recruiting-coordinator");
  const designer = await gate.create(ctx, "job_openings", { title: "Designer", status: "Open" });
  const ada = await gate.create(ctx, "candidates", { name: "Ada", opening: designer.id, stage: "Interview", applied: "2026-11-24", next_step: "2026-12-08" });
  const read = await gate.get(ctx, "candidates", ada.id);
  const table = (await registry.loadTables(home.options)).find((entry) => entry.key === "candidates");
  const value = (key) => read[table.fields.find((field) => field.key === key).id];
  assert.deepEqual([value("opening")?.id, value("applied"), value("next_step")], [String(designer.id), "2026-11-24", "2026-12-08"]);
});
