import type { Knex } from "knex";
import { HOME, connectTestDb, expect, homeApi, keepShot, shotPath, test, type Page } from "./harness";
import { homeAdditions } from "../support/homeAdditions.mjs";

// Study's quizzes (its template, installed once for the file and published at once, D-293; each test makes its own
// course, unit, lesson and questions in it, as a person makes records in the Data tab). An app's choices wrap, never
// truncate (D-279; the owner on a phone, 7 Dec 2026: a Study quiz's answer read "B Right Speech, Right Action and Right
// Live…"): a question whose answer B is 120 characters long, on a 390 px phone and a 1280 px computer, every choice's
// whole answer drawn inside its item, its letter beside the first line, nothing running off the screen sideways. The way
// back out of a finished quiz (2 Dec 2026): a unit's lesson, its quiz answered to the end and Finish pressed, the lesson
// shows again and the shell's Up goes on to the unit, never back into the quiz (appNavigation.js returnsToTop). The
// install takes about 7.5 s (test pass, 2026-12-12), so the file makes it once. The Study app, its records and anything
// else it brought are taken away when the file ends (tests/support/homeAdditions.mjs). Runs on the Test Preview target:
// vibe64-helper playwright --target test-app test tests/e2e/study-quiz.spec.ts
test.use({ apiGuard: true });

let knex: Knex;
let additions: Awaited<ReturnType<typeof homeAdditions>>;
let app: { slug: string };

test.beforeAll(async ({ browser }) => {
  knex = connectTestDb();
  additions = await homeAdditions(knex);
  const page = await browser.newPage();
  try {
    // Installed, it is published at once (D-293).
    const installed = await (await homeApi(page)).post("/apps-templates/study/install", { again: true });
    expect(installed.published, installed.publishError).toBe(true);
    app = installed.app;
  } finally {
    await page.close();
  }
});

test.afterAll(async () => {
  await additions?.remove(knex);
  await knex?.destroy();
});

const ANSWER = "Right Speech, Right Action and Right Livelihood, the three parts of the Noble Eightfold Path that make up decent conduct";
const CHOICES = ["Right View", ANSWER, "Right Effort", "Right Concentration"];

// Each choice's words, as the browser lays them out: its text, whether its box holds all of it, and where its first line
// sits beside its letter.
async function choicesOn(page: Page) {
  const items = page.getByRole("main").locator(".app-list__item").filter({ visible: true });
  await expect(items).toHaveCount(CHOICES.length);
  return items.evaluateAll((elements) => elements.map((item) => {
    const title = item.querySelector(".app-list__title") as HTMLElement;
    const content = item.querySelector(".v-list-item__content") as HTMLElement;
    const badge = (item.querySelector(".v-avatar") as HTMLElement).getBoundingClientRect();
    const style = getComputedStyle(title);
    const lineHeight = parseFloat(style.lineHeight);
    const top = title.getBoundingClientRect().top;
    return {
      text: title.textContent?.trim(),
      whole: title.scrollWidth <= title.clientWidth && title.scrollHeight <= title.clientHeight && content.scrollWidth <= content.clientWidth && content.scrollHeight <= content.clientHeight,
      wraps: style.whiteSpace !== "nowrap" && style.textOverflow !== "ellipsis",
      lines: Math.round(title.getBoundingClientRect().height / lineHeight),
      // The badge's middle on the first line's middle, to the pixel.
      besideFirstLine: Math.abs(badge.top + badge.height / 2 - (top + lineHeight / 2)) <= 1,
      insideItem: item.getBoundingClientRect().right <= document.documentElement.clientWidth
    };
  }));
}
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("every choice of a quiz shows its whole answer, beside its letter, on a phone and a computer", async ({ page }) => {
  try {
    const api = await homeApi(page);
    const create = async (table: string, values: Record<string, unknown>) => {
      const answer = await api.post(`/app-data/tables/${table}/records`, { values });
      return answer.record ?? answer;
    };
    const course = await create("study_courses", { goal: "The Eightfold Path", title: "The Eightfold Path", status: "Ready" });
    const unit = await create("study_units", { course: course.id, position: 1, title: "Ethical conduct" });
    const lesson = await create("study_lessons", { course: course.id, unit: unit.id, position: 1, title: "Living well", goal: "Name the parts of ethical conduct", status: "New", text: "Three parts of the path are about how you live." });
    const [a, b, c, d] = CHOICES;
    await create("study_questions", { lesson: lesson.id, position: 1, question: "Which parts make up ethical conduct?", choice_a: a, choice_b: b, choice_c: c, choice_d: d, answer: "B", why: "Speech, action and livelihood." });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${HOME}/apps/${app.slug}/lesson/${lesson.id}`);
    await page.getByRole("button", { name: "Take the quiz" }).click();
    await expect(page.getByRole("main").getByText("Which parts make up ethical conduct?", { exact: true }).filter({ visible: true })).toBeVisible();

    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      // On a phone the long answer takes four lines and on a computer two, the short ones one; each whole, wrapping,
      // its letter beside its first line, inside the screen.
      await expect.poll(async () => {
        const choices = await choicesOn(page);
        return { lines: choices.map((choice) => choice.lines), words: choices.map((choice) => choice.text), drawn: choices.map((choice) => [choice.whole, choice.wraps, choice.besideFirstLine, choice.insideItem]), sideways: await sideways(page) };
      }, { message: `at ${width}px` }).toEqual({ lines: width === 390 ? [1, 4, 1, 1] : [1, 2, 1, 1], words: CHOICES, drawn: CHOICES.map(() => [true, true, true, true]), sideways: 0 });
    }
  } finally {
    await page.goto("about:blank");
  }
});

/** The shell's Up, in the app's bar. */
const up = (page: Page) => page.getByTestId("jskit-shell-back");

test("after a lesson's quiz is finished, Up goes back to its unit, not into the quiz", async ({ page }) => {
  try {
    const api = await homeApi(page);
    // A record made as the person makes one in the Data tab; its answer is the record, or { record }.
    const create = async (table: string, values: Record<string, unknown>) => {
      const answer = await api.post(`/app-data/tables/${table}/records`, { values });
      return answer.record ?? answer;
    };
    const course = await create("study_courses", { goal: "Knots", title: "Knots", status: "Ready" });
    const unit = await create("study_units", { course: course.id, position: 1, title: "First knots" });
    const lesson = await create("study_lessons", { course: course.id, unit: unit.id, position: 1, title: "The reef knot", goal: "Tie a reef knot", status: "New", text: "Right over left, then left over right." });
    // A unit's and a lesson's counts are roll-ups: the lesson and its questions linked to them fill them.
    for (const position of [1, 2]) {
      await create("study_questions", { lesson: lesson.id, position, question: `Question ${position}`, choice_a: "Right over left", choice_b: "Left twice", choice_c: "Under", choice_d: "Around", answer: "A", why: "That's the reef knot." });
    }

    await page.goto(`${HOME}/apps/${app.slug}/unit/${unit.id}`);
    await page.getByRole("main").getByText("The reef knot").filter({ visible: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`/apps/${app.slug}/lesson/${lesson.id}(\\?|$)`, "u"));
    await page.getByRole("button", { name: "Take the quiz" }).click();
    // Each question once it shows (the lesson's own text also says "Right over left"), answered by its choice A.
    for (const position of [1, 2]) {
      await expect(page.getByRole("main").getByText(`Question ${position}`, { exact: true }).filter({ visible: true })).toBeVisible();
      await page.getByRole("main").getByRole("listitem").filter({ hasText: "Right over left", visible: true }).click();
      await page.getByRole("button", { name: position === 2 ? "Finish the lesson" : "Next question" }).click();
    }
    // Finish shows the lesson again, done; Up from there is the unit.
    await expect(page).toHaveURL(new RegExp(`/apps/${app.slug}/lesson/${lesson.id}(\\?|$)`, "u"));
    await expect(page.getByRole("button", { name: "Try the quiz again" })).toBeVisible();
    await up(page).click();
    await expect(page).toHaveURL(new RegExp(`/apps/${app.slug}/unit/${unit.id}(\\?|$)`, "u"));
    await expect(page.getByRole("heading", { name: "First knots", level: 1 })).toBeVisible();
  } finally {
    // Off the app first, so it isn't left open while the next test's records come or the app goes.
    await page.goto("about:blank");
  }
});

// A course's top tile names the next lesson to do on a big course as on a small one (bug 59: on a course of 4 units and
// 16 lessons it showed "—", its formula having run past the app's limit of named-formula calls).
test("a course of 4 units and 16 lessons, its first lesson done, names the next lesson in its top tile", async ({ page }, testInfo) => {
  try {
    const api = await homeApi(page);
    const create = async (table: string, values: Record<string, unknown>) => {
      const answer = await api.post(`/app-data/tables/${table}/records`, { values });
      return answer.record ?? answer;
    };
    const course = await create("study_courses", { goal: "Sailing", title: "Sailing", status: "Ready" });
    const lessons: Array<{ id: string }> = [];
    for (const unit of [1, 2, 3, 4]) {
      const made = await create("study_units", { course: course.id, position: unit, title: `Unit ${unit}` });
      for (const step of [1, 2, 3, 4]) {
        lessons.push(await create("study_lessons", { course: course.id, unit: made.id, position: step, title: `Lesson ${unit}.${step}`, goal: `Learn ${unit}.${step}`, status: "New", text: `Lesson ${unit}.${step}'s words.` }));
      }
    }
    // The person's own progress (a personal table): the first lesson done.
    await create("study_progress", { course: course.id, lesson: lessons[0].id, done: true });

    await page.goto(`${HOME}/apps/${app.slug}/course/${course.id}`);
    const tile = page.getByRole("main").locator(".app-focus").filter({ visible: true });
    await expect(tile.locator(".app-focus__value")).toHaveText("Lesson 1.2");
    await expect(tile.locator(".app-focus__label")).toHaveText("Carry on where you left off");
    await keepShot(page, shotPath(testInfo, "study-course-tile.png"));
  } finally {
    await page.goto("about:blank");
  }
});
