import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { wherePlan } from "../../packages/bots/src/server/bulkData.js";
import { LIBRARY } from "../../packages/bots/src/server/templates.js";
import { templateFile } from "../support/templateFile.mjs";

// How many reads a template's words ask a bot for (D-130): each data_query is a tool call inside a model turn, so a
// check made one item at a time costs a round trip per issue or review, and a read of a whole table grows with every
// row it ever had. These hold the words that ask for one read of the rows the work uses, and compile each where they
// give against the template's own table, as the bot's data_query does (bulkData.js wherePlan).

/** Everything a template tells its bot: its job, every skill and every routine. */
const wordsOf = (slug) => {
  const template = LIBRARY.get(slug);
  return [
    template.instructions,
    ...template.skills.flatMap((skill) => [skill.description, skill.instructions]),
    ...template.routines.map((routine) => routine.what)
  ].join("\n");
};

/** A shared table's (D-130) or an app's table definition, as a template's own table is written. */
const catalogTable = (key) => JSON.parse(readFileSync(new URL(`../../packages/apps/catalog/${key}.json`, import.meta.url), "utf8"));
const appTable = (app, key) => templateFile(app).tables.find((table) => table.key === key);

/** A template's own table, or the shared or app table it uses, as the registry has it, fields by id. */
function tableOf(slug, key, table = LIBRARY.get(slug).tables.find((entry) => typeof entry === "object" && entry.key === key) || catalogTable(key)) {
  return {
    id: `t_${key}`,
    key,
    label: table.label || key,
    obsolete: false,
    fields: table.fields.map((field) => ({
      id: `f_${field.key}`,
      key: field.key,
      label: field.label || field.key,
      type: field.type,
      options: { required: field.required, choices: field.choices, target: field.target && `t_${field.target}` },
      obsolete: false
    }))
  };
}

/** A where as a bot writes it from the words, with the placeholders filled in. */
const compiles = (slug, key, where, table) => {
  const compiled = wherePlan(tableOf(slug, key, table), where);
  assert.equal(compiled.error, undefined, `${slug}: ${where}`);
};

test("Sieve skips the issues it already suggested in one read for them all, never an issue at a time", () => {
  const words = wordsOf("bug-triage-helper");
  assert.equal(words.includes("(data_query by repository and number)"), false);
  assert.ok(words.includes('found in one read for them all (data_query where repository == "<the repository>" && number >= <the lowest of their numbers>, with data_export past a page), never an issue at a time'));
  compiles("bug-triage-helper", "triage_suggestions", 'repository == "acme/shop" && number >= 412');
});

test("Kindly reads the reviews already kept from the new ones' days in one read, never a review at a time", () => {
  const words = wordsOf("review-replies");
  assert.equal(words.includes("Check with data_query that a review isn't there already before adding it."), false);
  assert.ok(words.includes("read the ones already kept from their days in one data_query (where date >= <the oldest new review's date>, with data_export past a page), never a review at a time"));
  compiles("review-replies", "reviews", 'date >= "2026-11-24"');
});

test("Minute Hand's weekly list reads the open actions, not every action of every meeting ever held", () => {
  const words = wordsOf("meeting-recap-writer");
  const open = 'read the open rows in the Meeting actions table (data_query where status == "Open", with data_export past a page)';
  assert.equal(words.split(open).length - 1, 2, "the job's words and the routine it makes");
  compiles("meeting-recap-writer", "meeting_actions", 'status == "Open"');
});

test("Tender's open quotes are the Sent ones, not the whole Quotes table", () => {
  assert.ok(wordsOf("quote-writer").includes('list from the Quotes table\'s Sent quotes (data_query where status == "Sent", with data_export past a page)'));
  compiles("quote-writer", "quotes", 'status == "Sent"');
});

// Quote numbers are text (Q-0099, Q-0100, or the person's own), so the highest is the highest number in them, never the
// last in a text sort, where Q-99 comes after Q-100 and Q-9999 after Q-10000.
test("Tender numbers a quote after the highest number among the newest quotes, compared as a number", () => {
  const words = wordsOf("quote-writer");
  assert.equal(words.includes("data_query sort -number"), false);
  const next = "carrying on from the highest number among the newest quotes (data_query sort -issued, limit 50), its digits compared as a number, never as text: Q-0100 follows Q-0099, and Q-10000 follows Q-9999";
  assert.equal(words.split(next).length - 1, 2, "its job's words and its Getting started skill");
});

// data_query answers a page of at most 50 rows: a read whose rows the work needs every one of says to go on past it
// with data_export, as Minute Hand's does.
test("Keel reads every open deal and to-do, past a page", () => {
  assert.ok(wordsOf("deal-follow-ups").includes('and the open to-dos in the "Deal follow-ups" list, with data_query, and with data_export past a page.'));
});

test("Shortlist's weekly status reads every candidate still in play, past a page", () => {
  assert.ok(wordsOf("recruiting-coordinator").includes('read the candidates still in play (data_query where stage in ["Applied", "Interview", "Offer"], with data_export past a page)'));
  compiles("recruiting-coordinator", "candidates", 'stage in ["Applied", "Interview", "Offer"]');
});

test("Leeway's summary reads the leave requests of the current leave years, past a page, not the whole table's first page", () => {
  const words = wordsOf("time-off-tracker");
  assert.equal(words.includes('Read the rows of the "Leave requests" table with data_query.'), false);
  assert.ok(words.includes('Read the rows of the "Leave requests" table that end in the current leave years (data_query where to >= "<the earliest start of anyone\'s current leave year>", with data_export past a page).'));
  compiles("time-off-tracker", "leave_requests", 'to >= "2026-01-01"');
});

test("Ramp reads every issue already found on the page, past a page", () => {
  const words = wordsOf("accessibility-checker");
  assert.ok(words.includes('for issues already found on this page (data_query where page == "<the page\'s address>", with data_export past a page)'));
  compiles("accessibility-checker", "accessibility_issues", 'page == "https://example.com/shop"');
});

// A routine runs a whole turn each time (D-130), so the rhythms a template offers as examples are the ones its work
// needs: new enquiries and failed runs a day, not a turn every hour or three, which the person would pick from the card.
test("Porchlight and Bisect offer daily rhythms as their examples, never an hourly one", () => {
  for (const [slug, daily] of [["website-enquiries", '"Every day, 8am and 5pm"'], ["failed-build-investigator", '"Every day 8am"']]) {
    const words = wordsOf(slug);
    assert.doesNotMatch(words, /\bEvery (?:hour|\d+ hours)\b/u, `${slug}: no hourly example`);
    assert.ok(words.includes(daily), `${slug}: ${daily}`);
  }
});

// A batch of new rows is checked against a table in one data_query for them all and added with one data_import of a
// CSV file (D-183), never a data_query and a data_create per row: each is a tool call inside the model's turn.
const ONE_IMPORT = /\bone data_import\b/u;
const PER_ROW_CREATE = /\b(?:Add each [^.\n]*with data_create|\(data_create\), unless it's there already|with data_create, checking the list first)/u;

test("Earshot checks its new mentions' links in one read and adds them with one data_import", () => {
  const words = wordsOf("brand-mention-digest");
  assert.doesNotMatch(words, PER_ROW_CREATE);
  assert.ok(words.includes('found in one read for all the links you found (data_query where link in ["<each link>"]), never a mention at a time'));
  assert.ok(words.includes('Add them all to the "Mentions log" table with one data_import from a file in /files/chat, never a data_create per mention'));
  compiles("brand-mention-digest", "mentions", 'link in ["https://example.com/a", "https://example.com/b"]');
});

test("Wayfarer finds a batch's companies and their prospects in one read each and adds them with data_import", () => {
  const words = wordsOf("prospect-research");
  assert.equal(words.includes("checking with data_query first"), false);
  assert.ok(words.includes('find the batch\'s companies in the organisations table in one read (data_query where name in ["<each company>"]) and their Prospects rows in one more (data_query where organisation in ["<their ids>"]), never a company at a time'));
  assert.ok(words.includes("to the organisations table with one data_import, then a row for each company to the Prospects table"));
  compiles("prospect-research", "organisations", 'name in ["Acme", "Brightco"]');
  compiles("prospect-research", "prospects", 'organisation in ["12", "15"]');
});

test("Docket checks a round's names in one read and adds its documents with one data_import a kind", () => {
  const words = wordsOf("receipts-and-invoices");
  assert.equal(words.includes("after checking with data_query that they aren't there already"), false);
  assert.ok(words.includes('after checking a round\'s names in one read for them all (data_query where name in ["<each name>"])'));
  assert.ok(words.includes("each kind with one data_import from a file in /files/chat (amounts in units, 12.50), never a data_create per document"));
  compiles("receipts-and-invoices", "organisations", 'name in ["Acme", "Brightco"]');
});

test("Shoebox looks for a batch's duplicates in one read and logs the batch with one data_import", () => {
  const words = wordsOf("expense-receipt-tidy");
  assert.equal(words.includes("(data_query by supplier, amount and date)"), false);
  assert.doesNotMatch(words, PER_ROW_CREATE);
  assert.ok(words.includes("one read for the whole batch: data_query where amount in [<each amount in whole cents>], with data_export past a page, then compare supplier and date, never a receipt at a time"));
  assert.ok(words.includes('add the batch\'s expenses to the "Expenses" table with one data_import from a file in /files/chat, never a data_create per receipt'));
  compiles("expense-receipt-tidy", "expenses", "amount in [1250, 4999]");
  compiles("expense-receipt-tidy", "organisations", 'name in ["Acme", "Brightco"]');
});

test("Tickler looks several suppliers up in one read and adds several agreements with data_import", () => {
  const words = wordsOf("supplier-contract-tracker");
  assert.equal(words.includes("look it up with data_query before adding a new one"), false);
  assert.ok(words.includes('look suppliers up before adding new ones, all of a batch in one read (data_query where name in ["<each supplier>"]), never one at a time'));
  assert.ok(words.includes("then the agreements to the Contracts table with another (each from a file in /files/chat), never a data_create per agreement"));
  compiles("supplier-contract-tracker", "organisations", 'name in ["Acme", "Brightco"]');
});

test("Satchel checks a week's requests in one read and adds the new ones with one data_import", () => {
  const words = wordsOf("school-admin-helper");
  assert.doesNotMatch(words, PER_ROW_CREATE);
  assert.ok(words.includes('Check them against the School items table in one read for them all (data_query where title in ["<each request\'s title>"]), never a request at a time, add the new ones with a date with one data_import'));
  compiles("school-admin-helper", "school_items", 'title in ["Trip form", "Swimming kit"]');
});

test("Kitbag finds the places and clubs named in one read a table and adds rows with data_import", () => {
  const words = wordsOf("kids-activities-planner");
  assert.equal(words.includes("Add each place and club they name, unless it's there already"), false);
  assert.ok(words.includes('found in one read of each table (data_query where name in ["<each name>"]) and added with one data_import each'));
  assert.match(words, ONE_IMPORT);
  compiles("kids-activities-planner", "places", 'name in ["Leisure centre", "Library"]');
  compiles("kids-activities-planner", "organisations", 'name in ["Otters Swim Club"]');
});

test("Doorstep adds a starter's checklist with one data_import, not a data_create per step", () => {
  const words = wordsOf("new-starter-onboarding");
  assert.equal(words.includes("then add each item to the Onboarding steps table linked to them"), false);
  assert.ok(words.includes("then add all the items to the Onboarding steps table with one data_import from a file in /files/chat, never a data_create per item"));
});

test("Pantry checks the Shopping list in one read and adds the week with data_import", () => {
  const words = wordsOf("weekly-meal-planner");
  assert.doesNotMatch(words, PER_ROW_CREATE);
  assert.ok(words.includes('(data_query on shopping_wants where name in ["<each thing>"], counting only rows neither done nor removed), never a thing at a time'));
  assert.ok(words.includes("Then add the dinners to the Meals table with one data_import"));
  compiles("weekly-meal-planner", "shopping_wants", 'name in ["Rice", "Leeks"]');
});

// Every Shopping list row names its item (shopping_wants.item, required): a thing new to the home is added to its Shopping
// items first, all of them in one read and one import, or the whole import of the list's rows is refused.
test("Pantry finds or adds the week's Shopping items before it adds their Shopping list rows", () => {
  const words = wordsOf("weekly-meal-planner");
  assert.ok(words.includes('(data_query on shopping_items where name in ["<each thing>"]) and add the missing ones there with one data_import'));
  assert.ok(words.includes("each row naming its item, with its name, amount, unit, added (today), done no, removed no and the meal it's for"));
  compiles("weekly-meal-planner", "shopping_items", 'name in ["Rice", "Leeks"]');
});

// A bill's next due date is required: one told without it is asked for, never guessed, as the bot's words say of every figure.
test("Billfold asks for a bill's next due date before adding it, never guessing it", () => {
  assert.ok(wordsOf("household-bills-tracker").includes("When it's next due is a must-know before a bill is added: when the person didn't say, ask for it in one question, and never guess it."));
});

// A request with no date isn't kept in the School items table (its due is required): each round-up carries the last
// one's undated requests forward, so one is listed until it's dated or done.
test("Satchel's round-up carries the last round-up's undated requests forward", () => {
  assert.ok(wordsOf("school-admin-helper").includes('carrying forward the "No date given" items of the last "School round-up" document in /files/chat (read it first) that aren\'t done or dated yet'));
});

test("Doorstep asks only for what the person hasn't said about a starter, in one question", () => {
  const words = wordsOf("new-starter-onboarding");
  assert.equal(words.includes("2. Ask for the starter's first name, role, start date, manager"), false);
  assert.ok(words.includes("2. Ask for whichever of the starter's first name, role, start date, manager, working pattern and any adjustments they've asked for (the practical need only, not the reason) the person hasn't said, in one question."));
});

test("Keel finds several contacts' last mail in one search, never a search per deal", () => {
  const words = wordsOf("deal-follow-ups");
  assert.equal(words.includes("For each deal, if mail is connected, find the last exchange"), false);
  assert.ok(words.includes("find the deals' last exchanges with one search for several contacts at once, never a search per deal"));
  assert.ok(words.includes("<one contact's address> OR <another's> newer_than:14d"));
});

test("Restock reads every stock row with data_export, not one data_query page", () => {
  const words = wordsOf("shop-stock-keeper");
  assert.equal(words.includes('table with data_query (quantity, reorder_at, supplier, use_by)'), false);
  assert.ok(words.includes("Read every row of the Items table (quantity, reorder_at), the Item suppliers table and the Use-by dates table whole with data_export"));
});

test("Sweep reads last week's rows by their due dates, not the newest page of chores", () => {
  const words = wordsOf("family-chores-rota");
  assert.equal(words.includes("Read last week's rows in the Chores table (data_query), and"), false);
  assert.ok(words.includes('(data_query where due >= "<last week\'s first day>" && due <= "<last week\'s last day>", with data_export past a page)'));
  compiles("family-chores-rota", "chores", 'due >= "2026-11-23" && due <= "2026-11-29"');
});

test("Chorus reads the posts planned from four weeks ago, not every post ever planned", () => {
  const words = wordsOf("social-post-calendar");
  assert.equal(words.includes("read the posts already planned so you don't repeat them"), false);
  assert.ok(words.includes('(data_query on publishing_posts where ideal_at >= "<the day four weeks ago>" && ideal_at <= "<the end of next week>", with data_export past a page)'));
  compiles("social-post-calendar", "publishing_posts", 'ideal_at >= "2026-11-02" && ideal_at <= "2026-12-06"', appTable("content_calendar", "publishing_posts"));
});

test("Herald reads the approved posts that are due in one read, and their channels in one more", () => {
  const words = wordsOf("social-poster");
  assert.ok(words.includes('one read (data_query on publishing_posts where (status == "Queued" || status == "Typed in") && (ideal_at == "" || ideal_at <= "<now>"), with data_export past a page), then the channels they\'re on in one more (data_query on publishing_channels where id in [their ids])'));
  compiles("social-poster", "publishing_posts", '(status == "Queued" || status == "Typed in") && (ideal_at == "" || ideal_at <= "2026-12-12T09:00:00Z")', appTable("content_calendar", "publishing_posts"));
  compiles("social-poster", "publishing_channels", 'id in ["12", "15"]', appTable("content_calendar", "publishing_channels"));
});

test("Streak's weekly review reads the last 12 weeks of checks for its streaks, not every check ever", () => {
  const words = wordsOf("habit-tracker");
  assert.equal(words.includes("the longest streak so far"), false);
  assert.ok(words.includes('the longest streak in the last 12 weeks from the Habit checks rows of those weeks, read in one go (data_query where day >= "<the day 12 weeks ago>", with data_export past a page)'));
  compiles("habit-tracker", "habit_checks", 'day >= "2026-09-07"');
});
