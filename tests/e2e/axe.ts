import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, type Locator, type Page } from "@playwright/test";
import { type ContrastPage, injectContrastMaths, settledScreen, stillAnimatingFindings } from "./readable";

// axe-core's text contrast rule (WCAG 2 AA 1.4.3, color-contrast) on a screen as it is shown, with readable.ts's audit
// beside it (screens-contrast.spec.ts). Its script is evaluated in the page through the browser's debugging protocol,
// which the app's content security policy doesn't govern, as a person's own extension would run it.
//
// A text whose contrast axe can't decide is not a pass. axe answers "incomplete" for a text when it can't tell what is
// drawn behind it (its messageKey says why: bgOverlap, a layer it can't see through above the text;
// elmPartiallyObscured, bgImage, bgGradient, pseudoContent, ...), and a check that asked for violations only passes
// every such text, an unreadable one too: an overlay's root as big as the window over every text (a menu mounted while
// closed, which JSKIT's material.css now hides), or a control's state layer over its label, made axe blind to whole
// screens. So every text that comes back incomplete fails the check, named with axe's reason, unless the screen excuses
// it by its words and that reason, saying why it's fine (an Excuse, screens-contrast.spec.ts): a new undecided text
// fails until someone decides it.
//
// One reason this check decides itself: elmPartiallyObscuring, a text of several lines whose lines lie over different
// elements. axe decides a text only when each line's whole element stack is the same, down to the page, so a dialog's
// paragraph over a page with varied content stays undecided, though the dialog's card, opaque, hides what differs. The
// check takes the browser's element stack at the centre of each line, cuts each at its first opaque background
// (cutAtOpaque) and, when the parts are the same and nothing but the text's own ancestors, measures the text with
// readable.ts's contrast maths: below its minimum it is a violation naming the ratio, else it passes. Anything it can't
// compose exactly stays undecided, with its reason.

const AXE_SOURCE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

type Related = { target: string[]; html: string };
/** An axe violation: each node with axe's reason (failureSummary) and the elements its checks relate to it (relatedNodes). */
type AxeViolation = {
  id: string;
  help: string;
  nodes: Array<{ target: string[]; html: string; failureSummary?: string; any: Array<{ relatedNodes?: Related[] }>; all: Array<{ relatedNodes?: Related[] }>; none: Array<{ relatedNodes?: Related[] }> }>;
};
type Check = { data?: { messageKey?: string } | null; message: string; relatedNodes?: Related[] };
/** A rule's nodes whose answer axe couldn't decide, each with its checks' reasons and the elements they relate to it. */
type AxeIncomplete = { id: string; nodes: Array<{ target: string[]; html: string; any: Check[] }> };
/** A text whose contrast axe couldn't decide: its own words, axe's reasons and the line naming it. */
type Undecided = { text: string; reasons: string[]; line: string };
/** A check's texts whose contrast axe couldn't decide: those decided here below their minimum, and the rest. */
type UndecidedContrast = { violations: string[]; undecided: Undecided[] };
/** The page once injectAxe has put axe, undecidedContrast and violationLines in it. */
type AxePage = {
  axe: { run: (context: unknown, options: unknown) => Promise<{ violations: AxeViolation[]; incomplete: AxeIncomplete[] }> };
  undecidedContrast: (incomplete: AxeIncomplete[]) => UndecidedContrast;
  violationLines: (violations: AxeViolation[]) => string[];
};

/**
 * A text of a screen whose contrast axe can't decide, excused: its own words (`text`, whitespace folded, as the finding
 * names them), axe's reason (`reason`, a messageKey such as bgImage, or this check's own for a text of several lines),
 * and why it's fine (`why`). Every reason axe gives the text must be the excused one.
 */
export type Excuse = { text: string; reason: string; why: string };

/**
 * Puts axe in the page's document once, with `violationLines` and `undecidedContrast`: the checks of one load, in each
 * scheme and at each width, share it; a new load gets its own. `violationLines` names each violation's rule and up to
 * five of the elements it found, each with axe's reason and up to three elements its checks relate to it (the element
 * whose background a text was read against). `undecidedContrast` names each text of an axe result whose contrast axe
 * couldn't decide, with its reasons and up to three elements they relate to it (for bgOverlap, what lies over it), and
 * decides those axe left elmPartiallyObscuring that it can (decidePartial): one below its minimum is a violation, one
 * above it passes. Two are not counted:
 *
 * - An empty field that axe leaves undecided only for having no value (`emptyValue`): it draws no value of its own, the
 *   label resting over it is a text axe reads on its own, and its shown placeholder, which axe never reads, is decided by
 *   readable.ts in ::placeholder's colour and opacity (screens-contrast.spec.ts).
 * - A text of a Vuetify field (its label, selection, value or shown placeholder) that axe finds under the field's own
 *   outline (`bgOverlap`): Vuetify draws the outline, an absolute box, over the field's content, so axe judges no
 *   field's text however it is coloured. readable.ts measures each of them against the field's background instead.
 */
async function injectAxe(page: Page) {
  if (await page.evaluate(() => "axe" in window)) return;
  await injectContrastMaths(page);
  await page.evaluate(AXE_SOURCE);
  await page.evaluate(() => {
    const { pixel, over, contrast, hex, minimum } = (window as unknown as ContrastPage).contrastMaths;
    // A target in a shadow root is no selector of the document.
    const elementOf = (target: string[]) => {
      try {
        return document.querySelector(target.join(" "));
      } catch {
        return null;
      }
    };
    const notCounted = (element: Element | null, reasons: string[]) => {
      // An empty field (emptyValue) has no value for axe to read, and axe never reads a placeholder: readable.ts decides
      // a shown placeholder's contrast, in ::placeholder's colour and opacity, beside this check (screens-contrast.spec.ts).
      if ((element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) && element.value === ""
        && reasons.every((reason) => reason === "emptyValue")) return true;
      return reasons.every((reason) => reason === "bgOverlap") && Boolean(element?.closest(".v-field"));
    };
    const flat = (text: string, length: number) => text.replace(/\s+/gu, " ").trim().slice(0, length);
    const relatedOf = (checks: Array<{ relatedNodes?: Related[] }>) => {
      const related = checks.flatMap((check) => check.relatedNodes ?? []);
      return [...new Map(related.map((element) => [element.target.join(" "), element])).values()].slice(0, 3)
        .map((element) => ` related ${element.target.join(" ")}: ${flat(element.html, 100)}`).join("");
    };
    (window as unknown as AxePage).violationLines = (violations) => violations.map((violation) => {
      const nodes = violation.nodes.slice(0, 5).map((node) => {
        const why = node.failureSummary ? ` [${flat(node.failureSummary, 300)}]` : "";
        return `${node.target.join(" ")}: ${flat(node.html, 160)}${why}${relatedOf([...node.any, ...node.all, ...node.none])}`;
      });
      return `${violation.id}: ${violation.help} (${violation.nodes.length} found: ${nodes.join("; ")})`;
    });
    const named = (element: Element) => `${element.tagName.toLowerCase()}${element.id ? `#${element.id}` : ""}${[...element.classList].slice(0, 2).map((name) => `.${name}`).join("")}`;
    // The browser's element stack at the centre of each line box of the text's own text, the points axe reads its
    // line stacks at (getTextElementStack). Every element is hit for these reads, pointer-events: none ones too
    // (Vuetify's overlays and state layers), since hit testing skips them but they still paint; the sheet is taken away
    // before the page paints again. A line out of the view has an empty stack.
    const lineStacks = (element: Element) => {
      const lines = [...element.childNodes].filter((child) => child.nodeType === Node.TEXT_NODE && child.textContent?.trim())
        .flatMap((child) => {
          const range = document.createRange();
          range.selectNodeContents(child);
          return [...range.getClientRects()];
        })
        .filter((line) => line.width >= 1 && line.height >= 1);
      const hits = new CSSStyleSheet();
      hits.replaceSync("*, *::before, *::after { pointer-events: auto !important; }");
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, hits];
      try {
        return lines.map((line) => document.elementsFromPoint(line.left + line.width / 2, line.top + line.height / 2)
          .filter((layer) => layer.checkVisibility({ opacityProperty: true, visibilityProperty: true })));
      } finally {
        document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== hits);
      }
    };
    // Stands in for axe's _getBackgroundStack, which decides a text only when every line's whole element stack equals
    // the first line's (shallowArraysEqual) and answers elmPartiallyObscuring otherwise, though nothing below an
    // opaque background shows through it. Each line's stack is cut at its first element with an opaque background
    // colour; the parts must be the same at every line and hold only the text's own element and its ancestors, the
    // opaque one last. Returns that part, top first, or why the text stays undecided.
    const cutAtOpaque = (element: Element, stacks: Element[][]): Element[] | string => {
      if (stacks.length === 0 || stacks.some((stack) => stack.length === 0)) return "a line out of the view";
      const cuts = stacks.map((stack) => stack.slice(0, stack.findIndex((layer) => pixel(getComputedStyle(layer).backgroundColor).a >= 1) + 1));
      const [first] = cuts;
      if (cuts.some((cut) => cut.length === 0)) return "no opaque background under a line";
      if (cuts.some((cut) => cut.length !== first.length || cut.some((layer, at) => layer !== first[at]))) return "its lines lie on different layers";
      const stranger = first.find((layer) => !layer.contains(element));
      return stranger ? `${named(stranger)} in its line stacks is not its ancestor` : first;
    };
    // A text axe left elmPartiallyObscuring, decided when what is drawn under it composes exactly: its colour over the
    // opaque background and each translucent background between (cutAtOpaque), none with an image or gradient or a
    // pseudo-element painting, and no opacity, filter, blend or mask on it or an ancestor. Else why it stays undecided.
    const decidePartial = (element: Element) => {
      const cut = cutAtOpaque(element, lineStacks(element));
      if (typeof cut === "string") return cut;
      for (let at: Element | null = element; at; at = at.parentElement) {
        const style = getComputedStyle(at);
        if (Number(style.opacity) < 1) return `${named(at)} has opacity ${style.opacity}`;
        if (style.filter !== "none" || style.backdropFilter !== "none" || style.mixBlendMode !== "normal" || style.maskImage !== "none") {
          return `${named(at)} has a filter, blend or mask`;
        }
      }
      for (const layer of cut) {
        const painting = [getComputedStyle(layer), getComputedStyle(layer, "::before"), getComputedStyle(layer, "::after")]
          .filter((style, at) => at === 0 || !["none", "normal"].includes(style.content));
        if (painting.some((style, at) => style.backgroundImage !== "none" || (at > 0 && pixel(style.backgroundColor).a > 0))) {
          return `${named(layer)} has a background image or a pseudo-element painting`;
        }
      }
      const [opaque, ...translucent] = [...cut].reverse().map((layer) => pixel(getComputedStyle(layer).backgroundColor));
      const background = translucent.reduce((under, layer) => (layer.a > 0 ? over(layer, layer.a, under) : under), opaque);
      const style = getComputedStyle(element);
      const painted = pixel(style.color);
      const foreground = over(painted, painted.a, background);
      return { ratio: contrast(foreground, background), minimum: minimum(style), colours: `${hex(foreground)} on ${hex(background)}` };
    };
    (window as unknown as AxePage).undecidedContrast = (incomplete) => {
      const found: UndecidedContrast = { violations: [], undecided: [] };
      for (const node of incomplete.filter((rule) => rule.id === "color-contrast").flatMap((rule) => rule.nodes)) {
        const reasons = node.any.map((check) => check.data?.messageKey || check.message);
        const element = elementOf(node.target);
        if (notCounted(element, reasons)) continue;
        const said = `${node.target.join(" ")} (${reasons.join(", ")}): ${node.html.replace(/\s+/gu, " ").slice(0, 160)}`;
        const decided = element && reasons.every((reason) => reason === "elmPartiallyObscuring") ? decidePartial(element) : "";
        if (typeof decided === "string") {
          const text = flat(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement ? element.value : element?.textContent ?? "", 200);
          found.undecided.push({ text, reasons, line: `${said}${decided ? ` [${decided}]` : ""}${relatedOf(node.any)}` });
        } else if (decided.ratio < decided.minimum) {
          found.violations.push(`color-contrast: ${said} [${decided.ratio.toFixed(2)}:1, ${decided.colours}, below its ${decided.minimum}:1; decided from its line stacks]`);
        }
      }
      return found;
    };
  });
}

/** The excuse `excused` gives an undecided text: its words, and every reason axe gives it the excused one. */
const excuseOf = (excused: readonly Excuse[], { text, reasons }: Undecided) =>
  excused.find((excuse) => excuse.text === text && reasons.every((reason) => reason === excuse.reason));

/**
 * Each text of the page, or of `scope`, below its contrast minimum by axe's color-contrast rule, named with up to five
 * of the elements it found, and each text whose contrast axe couldn't decide (undecidedContrast) but those `excused`,
 * read once the screen's animations have ended (readable.ts, settledScreen); and the excuses that read used.
 */
async function axeContrastRead(page: Page, scope: Locator, excused: readonly Excuse[]) {
  await injectAxe(page);
  const running = await settledScreen(page);
  const { violations, partly: { violations: decided, undecided } } = await scope.evaluate(async (element) => {
    const { axe, undecidedContrast, violationLines } = window as unknown as AxePage;
    const { violations: found, incomplete } = await axe.run(
      { include: [element] },
      { runOnly: { type: "rule", values: ["color-contrast"] }, resultTypes: ["violations", "incomplete"] }
    );
    return { violations: violationLines(found), partly: undecidedContrast(incomplete) };
  });
  const unexcused = undecided.filter((text) => !excuseOf(excused, text))
    .map(({ line }) => `color-contrast: axe couldn't decide this text's contrast, and the screen doesn't excuse it: ${line}`);
  const used = excused.filter((excuse) => undecided.some((text) => excuseOf(excused, text) === excuse));
  return { findings: [...stillAnimatingFindings(running), ...violations, ...decided, ...unexcused], used };
}

/** The axe contrast findings of the page, or of `scope` in it, no text excused (axeContrastRead). */
export async function axeContrastFindings(page: Page, scope: Locator = page.locator("body")): Promise<string[]> {
  return (await axeContrastRead(page, scope, [])).findings;
}

/**
 * No axe contrast finding on the page, or within `scope`, but the undecided texts `excused` (axeContrastRead). Soft, so
 * one run lists all. Returns the excuses this read used.
 */
export async function expectAxeContrast(page: Page, where: string, scope: Locator = page.locator("body"), excused: readonly Excuse[] = []) {
  const { findings, used } = await axeContrastRead(page, scope, excused);
  expect.soft(findings, `${where}: axe's text contrast`).toEqual([]);
  return used;
}
