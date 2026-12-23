import assert from "node:assert/strict";
import test from "node:test";
import { GUIDE_LIMIT, appGuide } from "../../packages/apps/src/shared/appGuide.js";
import { templateFile } from "../support/templateFile.mjs";

// The app guide (D-147): everything about an app in plain labelled text, written by Mercbot the same way for every app
// from the app itself (no AI, no clock), so its bot knows it fully from the cached start of its prompt.

/** A template's tables as the registry hands them out (ids, labels, options), its personal ones with their Whose. */
function registryTables({ tables }) {
  return tables.map((table) => ({
    id: `t_${table.key}`,
    key: table.key,
    label: table.label || table.key.replace(/_/gu, " "),
    obsolete: false,
    fields: [...(table.personal ? [{ key: "whose", type: "person", label: "Whose", owner: true }] : []), ...table.fields].map(({ key, label, type, target, rollup, owner, ...options }) => ({
      id: `f_${table.key}_${key}`,
      key,
      label,
      type,
      obsolete: false,
      options: {
        ...options,
        ...(target ? { target: `t_${target}` } : {}),
        ...(owner ? { owner: true } : {}),
        ...(rollup ? { rollup: { ...rollup, from: `t_${rollup.from}`, link: `f_${rollup.from}_${rollup.link}`, ...(rollup.field ? { field: `f_${rollup.from}_${rollup.field}` } : {}) } } : {})
      }
    }))
  }));
}

const guideOf = (key, change = (definition) => definition) => {
  const app = templateFile(key);
  return appGuide({ name: app.name, description: app.description, definition: change(app.definition), tables: registryTables(app), scripts: app.scripts || [] });
};

test("Learn to program's guide names its screens, what each reads, its buttons and forms, its tables and fields, and its scripts", () => {
  const lines = guideOf("learn_to_program").split("\n");
  /** The lines from a heading to the next one, without the blank lines that close it. */
  const part = (heading) => {
    const after = lines.slice(lines.indexOf(heading) + 1);
    const end = after.findIndex((line) => line.startsWith("#"));
    const body = after.slice(0, end === -1 ? after.length : end);
    while (body.at(-1) === "") body.pop();
    return [heading, ...body];
  };
  assert.deepEqual(lines.filter((line) => line.startsWith("#")), [
    "# The app guide of \"Learn to program\"",
    "## Screens",
    "### Courses (screen learn)",
    "### Make an LLM (screen llm)",
    "### course (screen course)",
    "### l01 (screen l01)",
    "### l02 (screen l02)",
    "### l03 (screen l03)",
    "### l04 (screen l04)",
    "### l05 (screen l05)",
    "### l06 (screen l06)",
    "### l07 (screen l07)",
    "### l08 (screen l08)",
    "### l09 (screen l09)",
    "### l10 (screen l10)",
    "### l11 (screen l11)",
    "### l12 (screen l12)",
    "### l13 (screen l13)",
    "### l14 (screen l14)",
    "### lesson (screen lesson)",
    "### model (screen model)",
    "### quiz (screen quiz)",
    "## Tables",
    "### llm learners (llm_learners), each person's own: everyone sees and changes only their own records",
    "### llm messages (llm_messages), each person's own: everyone sees and changes only their own records",
    "### llm work (llm_work), each person's own: everyone sees and changes only their own records",
    "### prog answers (prog_answers), each person's own: everyone sees and changes only their own records",
    "### prog attempts (prog_attempts), each person's own: everyone sees and changes only their own records",
    "### prog courses (prog_courses)",
    "### prog lessons (prog_lessons)",
    "### prog progress (prog_progress), each person's own: everyone sees and changes only their own records",
    "### prog questions (prog_questions)",
    "### prog units (prog_units)",
    "## Tests",
    "## Scripts"
  ]);
  assert.deepEqual(part("# The app guide of \"Learn to program\""), [
    "# The app guide of \"Learn to program\"",
    "Written by Mercbot from the app itself: its screens, tables and scripts as they are in this version.",
    "What it's for: Learn Python or JavaScript your way: say what you want to learn, how much you know and what you'd like to make, and its coach writes you a course of short lessons, quizzes and exercises. Your code is checked by tests on a real computer, and when it fails the coach explains why. Comes with Make your own LLM, a ready-made course that builds a tiny language model by hand.",
    "It opens on Courses (screen learn).",
    "Its navigation (a bottom bar on a phone, a rail wider): Courses (learn), Make an LLM (llm)."
  ]);
  assert.deepEqual(part("### Courses (screen learn)"), [
    "### Courses (screen learn)",
    "Reads:",
    "- carry: what the script up_next answers, given {}",
    "- prog_courses_shown: what the script my_courses answers, given {}",
    "Shows:",
    "- focal value =size(data.carry) > 0 ? \"Carry on in \" + data.carry[0].course_title : \"\": =size(data.carry) > 0 ? data.carry[0].title : \"\" (shown when =size(data.carry) > 0)",
    "- button Carry on: runs the script carry_on",
    "- text: Courses",
    "- list of =data.prog_courses_shown, each item =row.title over =row.language + \" · \" + of(row.done, row.lessons) + \" lessons done\"",
    "  - tapping an item opens the screen course with {\"id\":\"=row.id\"}",
    "- the supporting pane Ready-made (beside the screen on a wide window, under it on a narrower one):",
    "  - text: Make your own LLM",
    "  - text: A ready-made course: fourteen short lessons from your first line of code, through counting, chance and the maths, to a tiny language model that reads a book and…",
    "  - button Open the course: opens the screen llm",
    "- floating button Write a course: opens the dialog new_course",
    "- dialog Write a course (new_course)",
    "  - text: Say what you'd like to learn, Python or JavaScript, how much you know and what you'd like to make, and Coach writes you a whole course: short lessons, a quiz fo…",
    "  - form adding to prog_courses: I want to learn (goal, its hint: And what you'd like to make with it), In (language), How much I know already (level)",
    "    - button Write my course: adds a record to prog_courses (=form.values), then closes the dialog new_course, then celebrates with Coach is planning your course: it's ready in a few minutes!"
  ]);
  assert.deepEqual(part("### lesson (screen lesson)"), [
    "### lesson (screen lesson)",
    "Opened with: id, mine",
    "Its title: =data.lesson.title",
    "It sits under the screen learn",
    "Reads:",
    "- answers: records of prog answers (prog_answers), where =lesson == params.id",
    "- attempts: records of prog attempts (prog_attempts), where =lesson == params.id, sorted by -at, at most 1",
    "- lesson: one record of prog lessons (prog_lessons) (the one =params.id)",
    "- mine: one record of prog progress (prog_progress) (the one =params.mine)",
    "Shows:",
    "- header: =data.lesson.title",
    "- focal value Your exercise: =data.mine.done ? \"Done\" : data.mine.tries > 0.0 ? \"Not yet\" : \"To do\"",
    "- chip: =string(int(data.mine.tries)) + (data.mine.tries == 1.0 ? \" try\" : \" tries\") (shown when =data.mine.tries > 0.0)",
    "- chip: =string(size(data.answers.filter(a, a.correct == true))) + \" of \" + string(int(data.lesson.questions)) + \" right in the quiz\" (shown when =data.lesson.questions > 0.0 && size(data.answers) >= data.lesson.questions)",
    "- What you'll learn: =data.lesson.goal",
    "- the top bar's actions (on a phone only the first icon stays an icon, the rest in its ⋮ menu):",
    "  - as an icon, button Take the quiz: runs the script quiz (shown when =data.lesson.questions > 0.0 && size(data.answers) < data.lesson.questions)",
    "  - as an icon, button Quiz again: runs the script quiz (shown when =data.lesson.questions > 0.0 && size(data.answers) >= data.lesson.questions)",
    "  - in its ⋮ menu, button Next lesson: runs the script open (shown when =data.mine.done)",
    "- text in Markdown: =data.lesson.text",
    "- text: Your exercise",
    "- primary callout: =data.lesson.exercise",
    "- form on =data.mine: Your code (code)",
    "  - button Check my answer: runs the script check",
    "- success notice Every test passed: Well done: on to the next lesson when you're ready. (shown when =size(data.attempts) > 0 && data.attempts[0].passed == true)",
    "- warning notice Not yet: =size(data.attempts) > 0 && data.attempts[0].explanation != \"\" ? data.attempts[0].explanation : \"Coach is looking at what went wrong…\" (shown when =size(data.attempts) > 0 && data.attempts[0].passed != true)",
    "- text: What the tests said (shown when =size(data.attempts) > 0)",
    "- code, with Copy: =size(data.attempts) > 0 ? data.attempts[0].output : \"\" (shown when =size(data.attempts) > 0)"
  ]);
  assert.deepEqual(part("### prog attempts (prog_attempts), each person's own: everyone sees and changes only their own records"), [
    "### prog attempts (prog_attempts), each person's own: everyone sees and changes only their own records",
    "- Whose (whose): person, whose record it is: each person sees only their own",
    "- Lesson (lesson): link, required, links to prog lessons (prog_lessons)",
    "- Code (code): longtext",
    "- Passed (passed): yesno",
    "- What the tests said (output): longtext",
    "- Coach's explanation (explanation): longtext",
    "- At (at): datetime"
  ]);
  assert.deepEqual(part("### prog lessons (prog_lessons)"), [
    "### prog lessons (prog_lessons)",
    "- Course (course): link, required, links to prog courses (prog_courses)",
    "- Unit (unit): link, required, links to prog units (prog_units)",
    "- Position (position): number",
    "- Lesson (title): text, required",
    "- What it teaches (goal): text",
    "- Status (status): choice, one of Writing, Fixing, New, Problem, Put away",
    "- What should be different (request): text",
    "- The bot's answer (material): longtext",
    "- Lesson (text): longtext",
    "- Exercise (exercise): longtext",
    "- Starting code (starter): longtext",
    "- Solution (solution): longtext",
    "- Tests (tests): longtext",
    "- What the computer said (check): longtext",
    "- Fixes (fixes): number",
    "- Questions (questions): number, roll-up: the count of prog questions (prog_questions) by lesson"
  ]);
  assert.deepEqual(part("### prog progress (prog_progress), each person's own: everyone sees and changes only their own records"), [
    "### prog progress (prog_progress), each person's own: everyone sees and changes only their own records",
    "- Whose (whose): person, whose record it is: each person sees only their own",
    "- Course (course): link, required, links to prog courses (prog_courses)",
    "- Lesson (lesson): link, required, links to prog lessons (prog_lessons), one record each",
    "- My code (code): longtext",
    "- Done (done): yesno",
    "- Tries (tries): number",
    "- Last attempt (last): link, links to prog attempts (prog_attempts)",
    "- Finished (finished): datetime"
  ]);
  assert.deepEqual(part("## Scripts"), [
    "## Scripts",
    "- answer (action, a button runs it): Keeps the person's own answer to a quiz question, and whether it's right.",
    "- build_course (job, when prog_courses records change (update), if =\"plan\" in changed && row.plan != \"\"): Makes the bot's plan into units and lessons to write, keeping the lessons whose title stays the same with everyone's progress.",
    "- carry_on (action, a button runs it): Opens the lesson the person carries on with: the first ready one they haven't done in the course they last finished a lesson in, else in the newest course.",
    "- check (action, a button runs it): Runs the person's code with the lesson's tests on the computer, keeps the attempt, celebrates a pass, and has the bot explain a failure in plain words.",
    "- llm_check (action, a button runs it): Runs the person's code with the lesson's checks on the computer, keeps what happened, and celebrates a pass.",
    "- llm_clear_chat (action, a button runs it): Clears the person's chat with their model.",
    "- llm_lessons (source, a screen reads what it answers): Lists the course's lessons with how far the person is in each, in their language.",
    "- llm_mine (action, a button runs it): Opens the person's own model: their book, its training and their chat with it.",
    "- llm_open (action, a button runs it): Opens a lesson (or the next one the person hasn't passed) with their own code for it, starting from the lesson's starting code.",
    "- llm_reply (action, a button runs it): Sends the person's words to their trained model on the computer and keeps its reply in their chat.",
    "- llm_start (action, a button runs it): Starts the person's course in the language they pick, or switches it to the other.",
    "- llm_train (job, when llm_learners records change (update), if =row.status == \"Training\" && \"status\" in changed): Trains a person's model on their book on the computer when they press Train, and keeps it on their record.",
    "- my_courses (source, a screen reads what it answers): The home's courses, newest first, each with how many of its lessons the person has done.",
    "- open (action, a button runs it): Opens a lesson (or the next one the person hasn't done) with their own code for it, starting from the lesson's starting code.",
    "- plan_course (job, when prog_courses records change (any), if =row.status == \"Planning\" && \"status\" in changed): When a course is new or planned again, has the app's bot plan its units and lessons from what the person wants, their language and level.",
    "- put_away_progress (job, when prog_lessons records change (update), if =row.status == \"Put away\" && \"status\" in changed): Puts away everyone's progress in the lessons a course's new plan put away, so a course counts only its lessons done.",
    "- quiz (action, a button runs it): Opens the person's next quiz question of a lesson, or the lesson once they've answered every one; again starts the quiz afresh.",
    "- quiz_choices (source, a screen reads what it answers): A question's answers to pick from, each with its letter, as the rows of a list.",
    "- rewrite (action, a button runs it): Writes a course's lessons that couldn't pass their own tests again, from the start.",
    "- up_next (source, a screen reads what it answers): The lesson the person carries on with: the first ready one they haven't done in the course they last finished a lesson in, else in the newest course.",
    "- verify_lessons (job, when prog_lessons records change (update), if =\"material\" in changed && row.material != \"\"): Runs each written lesson's solution against its tests on the computer: a lesson whose tests pass is ready, one that fails goes back to the bot to fix, at most t…",
    "- write_lessons (job, when prog_lessons records change (any), if =row.status == \"Writing\" && \"status\" in changed): Has the app's bot write each new lesson: its explanation, quiz, and an exercise with starting code, a solution and tests."
  ]);
});

test("the same app gives the same guide byte for byte, whatever order its definition's keys come back in", () => {
  // The database keeps an object's keys in its own order, never the order they were written in.
  const reversed = (value) => {
    if (Array.isArray(value)) return value.map(reversed);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).reverse().map(([key, inner]) => [key, reversed(inner)]));
  };
  const first = guideOf("study");
  assert.equal(guideOf("study"), first);
  assert.equal(guideOf("study", reversed), first);
  assert.equal(
    first.split("\n")[4],
    "Its navigation (a bottom bar on a phone, a rail wider): Learn (learn), Books (books), Progress (progress).",
    "Study's navigation, in its order"
  );
});

test("a guide longer than its limit lists only what acts on each screen first, then is cut with a note", () => {
  const long = (definition) => ({ ...definition, screens: Object.fromEntries(Array.from({ length: 30 }, (_, at) => [`page_${String(at).padStart(2, "0")}`, { content: Array.from({ length: 30 }, () => ({ type: "text", value: "A long paragraph. ".repeat(20) })) }])), home: "page_00" });
  const shortened = guideOf("todos", long);
  const screens = Array.from({ length: 30 }, (_, at) => `### page ${String(at).padStart(2, "0")} (screen page_${String(at).padStart(2, "0")})\n`);
  // The screens' texts go first: each screen keeps only its heading, as nothing on it acts.
  assert.equal(shortened, [
    '# The app guide of "To-dos"',
    "Written by Mercbot from the app itself: its screens, tables and scripts as they are in this version.",
    "What it's for: Named lists of to-dos, by department and person: who does what, by when, and what's overdue.",
    "It opens on page 00 (screen page_00).",
    "Its navigation (a bottom bar on a phone, a rail wider): To-dos (todos), Lists (lists), Departments (departments, under Settings).",
    "(The screens are shortened: only what acts on them is listed, as the whole guide is long.)",
    "",
    "## Screens",
    "",
    ...screens,
    "## Tables",
    "",
    // To-dos' own parts that act (its subtasks' roll-up and its rule) are kept whole: only the screens' texts were cut.
    "### todos (todos)",
    '- Open subtasks (open_subtasks): number, roll-up: the count of todos (todos) by f_todos_parent where =status == "" || status != "Done"',
    "",
    "## Tests",
    "Its tests replay what a person does and see what they get, on their own practice data, with each save and before Publish; the Builder keeps them with app_test_save and app_test_run.",
    "- Adding a to-do puts it under its day (2 steps)",
    "- A late to-do says how late, and one tomorrow says so (1 step)",
    "- Ticking a to-do marks it done, and Undo reopens it (4 steps)",
    "- A late to-do's page leads with how late it is (2 steps)",
    "- A list's page adds a to-do already on it (3 steps)",
    "- A to-do with no subtasks says how to split it (1 step)",
    "",
    "## Scripts",
    "- reopened_not_done (rule, before update of todos records are saved): Clears when a to-do was done once it's moved out of Done."
  ].join("\n"));
  assert.equal(shortened.length, 2248, `within the limit of ${GUIDE_LIMIT}`);
  const huge = (definition) => ({ ...definition, home: "page_000", screens: Object.fromEntries(Array.from({ length: 400 }, (_, at) => [`page_${String(at).padStart(3, "0")}`, { content: [{ type: "button", label: "Go on ".repeat(20), do: [{ go: { screen: "page_000" } }] }] }])) });
  const cut = guideOf("todos", huge);
  assert.equal(cut.length, GUIDE_LIMIT);
  const note = "\n(The rest of this guide is left out: it's longer than Mercbot keeps.)";
  assert.equal(cut.slice(-note.length), note);
});

// A checkbox's tick that only sets its done field is unticked by the platform (D-173): the guide says so, so the app's bot
// knows unticking works without the definition saying it.
test("a checkbox whose tick only sets its done field says unticking puts that field back", () => {
  const withTick = (definition) => {
    const [screenKey] = Object.keys(definition.screens);
    const screen = definition.screens[screenKey];
    return {
      ...definition,
      screens: {
        ...definition.screens,
        [screenKey]: { ...screen, content: [{ type: "list", rows: "=data.all", title: "=row.title", empty: "None.", leading: { checkbox: { checked: "=row.done", do: [{ update: { record: "=row", set: { done: true } } }] } } }, ...screen.content] }
      }
    };
  };
  const guide = guideOf("todos", withTick);
  const lines = guide.split("\n");
  const list = lines.indexOf("- list of =data.all, each item =row.title");
  // To-dos' screen reads its shared todos table, so its Reads come between its heading and what it shows.
  assert.equal(lines.findLast((line, at) => at < list && line.startsWith("#")), "### To-dos (screen todos)");
  assert.deepEqual(lines.slice(list - 1, list + 2), [
    "Shows:",
    "- list of =data.all, each item =row.title",
    "  - its checkbox, ticked when =row.done: ticking it changes =row (done); unticking it changes =row (done)"
  ]);
});

// The guide is one text for everyone who talks to the app's bot (D-147), so a private table (D-138) is never described
// in it: one the app doesn't name is left out, and one it names is listed by its name only, with no fields, choices or
// formulas, and a roll-up adding one up says what it adds up, not which of its fields.
test("a guide leaves out private tables its app doesn't name and lists only the names of those it does", () => {
  const field = (table, key, label, type, options = {}) => ({ id: `f_${table}_${key}`, key, label, type, obsolete: false, options });
  const tables = [
    {
      id: "t_staff", key: "staff", label: "Staff", obsolete: false,
      fields: [
        field("staff", "name", "Name", "text"),
        field("staff", "review", "Review", "link", { target: "t_reviews_private" }),
        field("staff", "paid", "Paid", "number", { rollup: { measure: "sum", from: "t_pay_private", link: "f_pay_private_staff", field: "f_pay_private_salary" } })
      ]
    },
    {
      id: "t_pay_private", key: "pay_private", label: "Pay", obsolete: false, access: { read: "managers", change: "managers" },
      fields: [
        field("pay_private", "staff", "Staff", "link", { target: "t_staff" }),
        field("pay_private", "salary", "Salary", "number"),
        field("pay_private", "band", "Band", "choice", { choices: ["Junior", "Senior"] }),
        field("pay_private", "bonus", "Bonus", "number", { formula: "=salary * 0.1" })
      ]
    },
    {
      id: "t_reviews_private", key: "reviews_private", label: "Reviews", obsolete: false, access: { read: "people", change: "people", people: ["7"] },
      fields: [field("reviews_private", "notes", "Notes", "longtext")]
    }
  ];
  const definition = { home: "main", screens: { main: { data: { staff: { from: "staff" }, pay: { from: "pay_private" } }, content: [{ type: "text", value: "Staff" }] } } };
  const guide = appGuide({ name: "Staff", definition, tables });
  assert.equal(guide.slice(guide.indexOf("## Tables")), [
    "## Tables",
    "",
    "### Pay (pay_private), private: only some people may see it, so its fields aren't described here",
    "",
    "### Staff (staff)",
    "- Name (name): text",
    "- Review (review): link, links to Reviews (reviews_private)",
    "- Paid (paid): number, roll-up: the sum of Pay (pay_private), a private table"
  ].join("\n"));
});

// A table everyone reads but only some people change (D-138) is described in full, and said to be so: never "private".
test("a table only some people change is described in full, saying who changes it", () => {
  const tables = [{
    id: "t_prices", key: "prices", label: "Prices", obsolete: false, access: { read: "everyone", change: "managers" },
    fields: [{ id: "f_prices_item", key: "item", label: "Item", type: "text", obsolete: false, options: {} }]
  }];
  const definition = { home: "main", screens: { main: { data: { prices: { from: "prices" } }, content: [{ type: "text", value: "Prices" }] } } };
  const guide = appGuide({ name: "Prices", definition, tables });
  assert.equal(guide.slice(guide.indexOf("## Tables")), [
    "## Tables",
    "",
    "### Prices (prices), everyone sees it, and only some people may change it",
    "- Item (item): text"
  ].join("\n"));
});

// A version's scripts are kept with their tables by id, as the server stores them (scripts.js): the guide still names
// each job's and rule's table by its key, as the Builder writes it, so the app's bot knows which table each watches.
test("a job's or rule's table kept by its id is named by its key in the guide", () => {
  const byId = (table) => `t_${table}`;
  // Chores has a rule, Learn to program jobs that watch tables.
  for (const key of ["chores", "learn_to_program"]) {
    const app = templateFile(key);
    const kept = app.scripts.map((script) => {
      const { settings = {} } = script;
      if (settings.table) return { ...script, settings: { ...settings, table: byId(settings.table) } };
      if (settings.watch?.table) return { ...script, settings: { ...settings, watch: { ...settings.watch, table: byId(settings.watch.table) } } };
      return script;
    });
    const guide = (scripts) => appGuide({ name: app.name, description: app.description, definition: app.definition, tables: registryTables(app), scripts });
    const scriptsOf = (text) => text.slice(text.indexOf("## Scripts"));
    assert.notDeepEqual(kept, app.scripts, `some of ${key}'s scripts have a table`);
    assert.equal(scriptsOf(guide(kept)), scriptsOf(guide(app.scripts)), key);
  }
});

// Cards, a gallery and a feed (D-177), a card's buttons (D-328) and a record page's head, focal value and notices are
// described as every other part is, so the app's bot can say what each shows and does.
const plants = [{
  id: "t_plants",
  key: "plants",
  label: "Plants",
  obsolete: false,
  fields: [
    { id: "f_name", key: "name", type: "text", label: "Name", obsolete: false, options: { required: true } },
    { id: "f_watered", key: "watered", type: "yesno", label: "Watered", obsolete: false, options: {} },
    { id: "f_left", key: "left", type: "number", label: "Left", obsolete: false, options: {} },
    { id: "f_at", key: "at", type: "datetime", label: "At", obsolete: false, options: {} }
  ]
}];
const plantsGuide = (piece, page = { type: "text", value: "Hi" }) => appGuide({
  name: "Plants",
  definition: {
    home: "list",
    screens: {
      list: { content: [{ type: "records", from: "plants", name: "plant", title: "=row.name", open: "plant", empty: "No plants yet.", ...piece }] },
      plant: { parent: "list", params: { id: { type: "string" } }, content: [page] }
    }
  },
  tables: plants
}).split("\n");
const water = (to) => [{ update: { record: "=row", set: { watered: to } } }];

test("the guide says what cards show, what tapping one does and what each card's button does", () => {
  const actions = [{ label: "Water", do: water(true), undo: water(false) }, { label: "Dry", confirm: "Dry it?", do: water(false) }];
  const lines = plantsGuide({ kind: "cards", actions, onCard: 1 });
  const at = lines.indexOf("- cards of =data.plants_shown, each =row.name");
  assert.deepEqual(lines.slice(at, at + 4), [
    "- cards of =data.plants_shown, each =row.name",
    '  - tapping one opens the screen plant with {"id":"=row.id"}',
    "  - on each card, button Water: changes =row (watered); its Undo changes =row (watered)",
    "  - in each card's menu, button Dry: asks first (Dry it?), then changes =row (watered)"
  ]);
});

test("the guide says what a feed shows and what tapping an entry does", () => {
  const lines = plantsGuide({ kind: "feed", time: "at", text: "=row.name" });
  const at = lines.indexOf("- feed of =data.plants_shown, each =row.name, newest first by at, its words =row.name");
  assert.deepEqual(lines.slice(at, at + 2), [
    "- feed of =data.plants_shown, each =row.name, newest first by at, its words =row.name",
    '  - tapping one opens the screen plant with {"id":"=row.id"}'
  ]);
});

test("the guide says a record page's head, focal value and notices", () => {
  const page = { type: "record", from: "plants", name: "plant", subtitle: "=row.left", focus: { value: "=row.left", label: "Left" }, notices: [{ title: "Dry", text: "Water it", tone: "warning", showIf: "=!row.watered" }], fields: ["left"] };
  const lines = plantsGuide({ kind: "list" }, page);
  const at = lines.indexOf("- header: =data.plants_record.name, under it =data.plants_record.left");
  assert.deepEqual(lines.slice(at, at + 3), [
    "- header: =data.plants_record.name, under it =data.plants_record.left",
    "- focal value Left: =data.plants_record.left",
    "- warning notice Dry: Water it (shown when =!data.plants_record.watered)"
  ]);
});
