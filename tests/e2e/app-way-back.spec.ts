import { HOME, connectTestDb, expect, homeApi, test, type Page } from "./harness";
import { homeAdditions } from "../support/homeAdditions.mjs";

// The way back out of a finished quiz (2 Dec 2026): in Study, a unit's lesson, its quiz answered to the end and Finish
// pressed, the lesson shows again and the shell's Up goes on to the unit, never back into the quiz (appNavigation.js
// returnsToTop). The Study app, its records and anything else it brought are taken away when the test ends
// (tests/support/homeAdditions.mjs). Runs on the Test Preview target: vibe64-helper playwright --target test-app test
// tests/e2e/app-way-back.spec.ts
test.use({ apiGuard: true });

const up = (page: Page) => page.getByTestId("jskit-shell-back");

test("after a lesson's quiz is finished, Up goes back to its unit, not into the quiz", async ({ page }) => {
  test.setTimeout(90_000);
  const knex = connectTestDb();
  const additions = await homeAdditions(knex);
  try {
    const api = await homeApi(page);
    // Installed, it is published at once (D-293).
    const { app, published, publishError } = await api.post("/apps-templates/study/install", { again: true });
    expect(published, publishError).toBe(true);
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
    // Off the app first, so its open page isn't left reading an app that's gone.
    await page.goto("about:blank");
    await additions.remove(knex);
    await knex.destroy();
  }
});
