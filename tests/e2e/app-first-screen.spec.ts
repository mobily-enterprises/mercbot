import { HOME, connectTestDb, expect, homeApi, test, type Page } from "./harness";
import { startApps } from "../support/appsFeatures.mjs";
import { homeAdditions } from "../support/homeAdditions.mjs";

// A screen's main task comes first, and what's behind it stays faint (D-283; the owner, 7 Dec 2026, on a Builder's "Vet
// Nursing Practice": 23 topic chips pushed the question a whole phone screen down, over pink paw prints too dark). The
// app built the new way: its Practice screen picks topics with a select ticking several ("Topics: All ▾", 23 topics),
// then the question and its four answers, over paw prints at 5%. On a 390 px phone and a 1280 px computer: the select
// is one outlined line with its ▾, the question and every answer sit inside the first screen, ticking topics narrows
// the question, and the paws drawn in the browser stay within 1.15:1 of the page. The app, its tables and records are
// taken away when the test ends (tests/support/homeAdditions.mjs). Runs on the Test Preview target:
// vibe64-helper playwright --target test-app test tests/e2e/app-first-screen.spec.ts
test.use({ apiGuard: true });

const TOPICS = [
  "Anaesthesia and analgesia", "Animal behaviour", "Animal husbandry", "Clinical pathology", "Communication", "Dentistry",
  "Diagnostic imaging", "Emergency and critical care", "Exotic animals", "Fluid therapy", "Infection control", "Laboratory skills",
  "Law and ethics", "Medical nursing", "Nutrition", "Pharmacology", "Practice administration", "Reproduction", "Surgical nursing",
  "Theatre practice", "Triage", "Wound management", "Work health and safety"
];
const QUESTION = "Which drug reverses an opioid overdose?";
const ANSWERS = ["Naloxone", "Atropine", "Adrenaline", "Ketamine"];
// The paws' colour and strength, as PAWS draws them.
const PINK = [0xe9, 0x1e, 0x63];
const PAW_OPACITY = 0.05;
const PAWS = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64'%3E%3Cg fill='%23e91e63' fill-opacity='0.05'%3E%3Ccircle cx='20' cy='20' r='6'/%3E%3Ccircle cx='44' cy='20' r='6'/%3E%3Cellipse cx='32' cy='42' rx='12' ry='10'/%3E%3C/g%3E%3C/svg%3E\")";
const PICKED = "=state.topics == \"\" || topic in state.topics.split(\",\")";

/** The Vet app on the fixtures' home, made and published as the Builder's save does, with its 23 topics and a question. */
async function vetApp(page: Page) {
  const knex = connectTestDb();
  const additions = await homeAdditions(knex);
  const server = await startApps({ knex });
  const home = await knex("workspaces").where({ slug: "you" }).first();
  const options = server.memberOptions(String(home.owner_user_id), { id: String(home.id), slug: "you" }, { role: "owner", permissions: ["workspace.settings.update"] });
  const actor = { type: "person", id: String(home.owner_user_id), name: "You" };
  try {
    await server.apps.registry.createTable(actor, { key: "vet_topics", label: "Topics", fields: [{ key: "name", type: "text", required: true }] }, options);
    await server.apps.registry.createTable(actor, { key: "vet_questions", label: "Questions", fields: [{ key: "question", type: "text", required: true }, { key: "topic", type: "link", target: "vet_topics" }] }, options);
    await server.apps.registry.createTable(actor, { key: "vet_answers", label: "Answers", fields: [{ key: "letter", type: "text", required: true }, { key: "text", type: "text" }, { key: "topic", type: "link", target: "vet_topics" }] }, options);
    const api = await homeApi(page);
    const create = async (table: string, values: Record<string, unknown>) => {
      const answer = await api.post(`/app-data/tables/${table}/records`, { values });
      return answer.record ?? answer;
    };
    const topics: Record<string, string> = {};
    for (const name of TOPICS) topics[name] = String((await create("vet_topics", { name })).id);
    await create("vet_questions", { question: QUESTION, topic: topics.Pharmacology });
    for (const [index, text] of ANSWERS.entries()) await create("vet_answers", { letter: "ABCD"[index], text, topic: topics.Pharmacology });
    const app = await server.apps.apps.createApp(actor, { name: "Vet Nursing Practice" }, options);
    const definition = {
      home: "practice",
      navigation: { items: [{ screen: "practice", label: "Practice", icon: "idea" }] },
      screens: {
        practice: {
          state: { topics: { type: "string", default: "" } },
          data: {
            topics: { from: "vet_topics", sort: "name" },
            questions: { from: "vet_questions", where: PICKED, limit: 1 },
            answers: { from: "vet_answers", where: PICKED, sort: "letter" }
          },
          content: [
            { type: "select", label: "Topics", bind: "state.topics", rows: "=data.topics", option: "=row.name", multiple: true },
            { type: "list", rows: "=data.questions", title: "=row.question", empty: "No question for these topics yet." },
            { type: "list", rows: "=data.answers", title: "=row.text", leading: { avatar: "=row.letter" }, empty: "No answers for these topics yet." }
          ]
        }
      },
      style: `:root { background: ${PAWS}, rgb(var(--v-theme-surface)) }`
    };
    expect((await server.apps.apps.saveDraft(actor, app.slug, definition, "Practice", options)).errors).toEqual([]);
    await server.apps.apps.publish(actor, app.slug, { canManage: true }, options);
    return { slug: app.slug, knex, additions, server };
  } catch (error) {
    await server.stop();
    await additions.remove(knex);
    await knex.destroy();
    throw error;
  }
}

/** The screen's Topics select, the combobox named by its label. */
const topicsSelect = (page: Page) => page.getByRole("main").getByRole("combobox", { name: "Topics" }).filter({ visible: true });
/** The question and its answers, each by its words, in the order they should show. */
const lines = (page: Page) => [QUESTION, ...ANSWERS].map((text) => page.getByRole("main").getByText(text, { exact: true }).filter({ visible: true }));

/**
 * Where the question and its answers sit, and the select's look, as the browser lays them out. The select's field (the
 * whole outlined box around its combobox) and its ▾ are read by Vuetify's classes: they're its look, not something a
 * person finds.
 */
async function layout(page: Page) {
  for (const line of lines(page)) await expect(line).toBeVisible();
  const tops = await Promise.all(lines(page).map((line) => line.evaluate((element) => Math.round(element.getBoundingClientRect().top))));
  return {
    select: await topicsSelect(page).evaluate((input) => {
      const field = input.closest(".v-input") as HTMLElement;
      return {
        outlined: field.querySelector(".v-field--variant-outlined") !== null,
        arrow: Math.round((field.querySelector(".v-select__menu-icon") as HTMLElement | null)?.getBoundingClientRect().width ?? 0),
        height: Math.round(field.getBoundingClientRect().height)
      };
    }),
    // In order, top to bottom.
    inOrder: tops.every((top, index) => index === 0 || top > tops[index - 1]),
    // The bottom of the last answer, against the window's height, with the page not scrolled.
    lastBottom: await lines(page).at(-1)!.evaluate((element) => Math.round(element.getBoundingClientRect().bottom)),
    windowHeight: await page.evaluate(() => window.innerHeight),
    scrolled: await page.evaluate(() => window.scrollY)
  };
}

/** WCAG's contrast of the paws, PINK at PAW_OPACITY over `background` ("rgb(r, g, b)"), each channel drawn to a whole byte. */
function expectedPawContrast(background: string) {
  const under = background.match(/\d+/gu)!.slice(0, 3).map(Number);
  const paw = under.map((channel, index) => Math.round(channel + (PINK[index] - channel) * PAW_OPACITY));
  const linear = (value: number) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  const luminance = ([r, g, b]: number[]) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  const [light, dark] = [luminance(under), luminance(paw)].sort((first, second) => second - first);
  return (light + 0.05) / (dark + 0.05);
}

/**
 * The paws as the browser draws them: the app area's background picture painted over its background colour on a canvas,
 * the strongest contrast any of its pixels has with the page's colour (WCAG's ratio).
 */
async function pawContrast(page: Page) {
  return page.locator("[data-app-style]").first().evaluate(async (area) => {
    const style = getComputedStyle(area);
    const url = /url\("(.*)"\)/u.exec(style.backgroundImage)?.[1];
    if (!url) return null;
    const background = style.backgroundColor;
    const picture = new Image();
    picture.src = url;
    await picture.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext("2d") as CanvasRenderingContext2D;
    context.fillStyle = style.backgroundColor;
    context.fillRect(0, 0, 64, 64);
    context.drawImage(picture, 0, 0);
    const linear = (value: number) => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (r: number, g: number, b: number) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
    const pixels = context.getImageData(0, 0, 64, 64).data;
    const page = luminance(pixels[0], pixels[1], pixels[2]);
    let strongest = 1;
    for (let index = 0; index < pixels.length; index += 4) {
      const here = luminance(pixels[index], pixels[index + 1], pixels[index + 2]);
      strongest = Math.max(strongest, (Math.max(here, page) + 0.05) / (Math.min(here, page) + 0.05));
    }
    return { ratio: Math.round(strongest * 1000) / 1000, background };
  });
}

test("a question screen with a 23-topic multi-select shows its question and answers in the first screen, over faint paws", async ({ page }) => {
  const made = await vetApp(page);
  try {
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      await page.goto(`${HOME}/apps/${made.slug}`);
      const shown = await layout(page);
      // One outlined line with its ▾ (Vuetify's comfortable outlined field, 48 px, and its 24 px icon); the question and
      // answers in order, the last above the window's foot, nothing scrolled.
      const { lastBottom, ...rest } = shown;
      expect({ ...rest, firstScreen: lastBottom <= shown.windowHeight }, `at ${width}px`).toEqual({
        select: { outlined: true, arrow: 24, height: 48 },
        inOrder: true,
        windowHeight: width === 390 ? 844 : 800,
        scrolled: 0,
        firstScreen: true
      });
      // The paws as drawn: PINK at 5 % over the page, as near as a pixel's whole bytes give, within D-283's 1.15:1.
      const paws = await pawContrast(page);
      expect(paws, "the paws are drawn").not.toBeNull();
      expect(paws!.ratio, `the paws at ${width}px`).toBeCloseTo(expectedPawContrast(paws!.background), 2);
      expect(paws!.ratio, `the paws stay within 1.15:1 of the page at ${width}px`).toBeLessThanOrEqual(1.15);
    }

    // Ticking topics narrows the question: Surgical nursing has none, Pharmacology has it back.
    // A click on the field, as a person clicks it: Vuetify draws its field over the select's input, which takes the click
    // (so Playwright's own check that the input itself gets it is skipped).
    await topicsSelect(page).click({ force: true });
    const menu = page.getByRole("listbox");
    // Every topic, by name (the screen's query sorts them so).
    await expect(menu.getByRole("option")).toHaveText([...TOPICS].sort());
    await menu.getByRole("option", { name: "Surgical nursing" }).click();
    // Both lists say so, the platform's words for a screen value narrowing them to nothing, with Clear filters.
    await expect(page.getByRole("main").getByText("Nothing matches these filters.")).toHaveCount(2);
    await menu.getByRole("option", { name: "Pharmacology" }).click();
    for (const line of lines(page)) await expect(line).toBeVisible();
    await page.keyboard.press("Escape");
    // The field shows the first picked and how many more.
    await expect(page.getByRole("main").getByText("Surgical nursing +1", { exact: true })).toBeVisible();
  } finally {
    await page.goto("about:blank");
    await made.server.stop();
    await made.additions.remove(made.knex);
    await made.knex.destroy();
  }
});
