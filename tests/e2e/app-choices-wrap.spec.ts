import { HOME, connectTestDb, expect, homeApi, test, type Page } from "./harness";
import { homeAdditions } from "../support/homeAdditions.mjs";

// An app's choices wrap, never truncate (D-279; the owner on a phone, 7 Dec 2026: a Study quiz's answer read "B Right
// Speech, Right Action and Right Live…"). Study's quiz, a question whose answer B is 120 characters long, on a 390 px
// phone and a 1280 px computer: every choice's whole answer is drawn inside its item, its letter beside the first line,
// and nothing runs off the screen sideways. The Study app, its records and anything else it brought are taken away when
// the test ends (tests/support/homeAdditions.mjs). Runs on the Test Preview target: vibe64-helper playwright --target
// test-app test tests/e2e/app-choices-wrap.spec.ts
test.use({ apiGuard: true });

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
  test.setTimeout(90_000);
  const knex = connectTestDb();
  const additions = await homeAdditions(knex);
  try {
    const api = await homeApi(page);
    // Installed, it is published at once (D-293).
    const { app, published, publishError } = await api.post("/apps-templates/study/install", { again: true });
    expect(published, publishError).toBe(true);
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
    await additions.remove(knex);
    await knex.destroy();
  }
});
