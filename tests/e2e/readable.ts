import { expect, type Locator, type Page } from "@playwright/test";

// The contrast audit of a whole screen, with axe's (axe.ts): every text the page draws against the background it is
// drawn on, as WCAG 2 measures it, in light and dark, at a phone's width and a computer's (screens-contrast.spec.ts).
//
// A text is every text node, and every field's value or shown placeholder (in ::placeholder's colour and opacity),
// which are no text nodes. A text's background here is its ancestors' backgrounds, composed: what lies on top of a text
// doesn't hide it from this audit, as it can hide it from axe, which asks what is drawn at the text (a layer it can't
// see through, such as an overlay's root over the whole window, leaves axe undecided). A background drawn by a
// positioned element that is not the text's ancestor, or by an image, is not seen here: axe reads those, and a text it
// can't decide is a finding there unless its screen excuses it (axe.ts, Excuse). A text its screen names as drawn
// straight on a drawing (DrawnOn), which neither sees through its transparent box, is measured here on the SVG shape
// drawn under it.

export const SCHEMES = Object.freeze(["light", "dark"] as const);
export const WIDTHS = Object.freeze([390, 1280]);

/** A colour as the sRGB pixel it paints: each channel 0 to 255, its alpha 0 to 1. */
export type Rgba = { r: number; g: number; b: number; a: number };
/**
 * The contrast maths of this audit, which axe.ts's check of a text axe left undecided shares (injectAxe), put in the
 * page by injectContrastMaths: both run in the page, so this is the one copy.
 */
export type ContrastMaths = {
  /** Any computed colour (rgb(), color(srgb ...), oklch(), ...) as the sRGB pixel it paints, painted once a colour. */
  pixel: (color: string) => Rgba;
  /** `top` at `alpha` over the opaque `base`. */
  over: (top: Rgba, alpha: number, base: Rgba) => Rgba;
  /** WCAG 2's contrast ratio of two opaque colours. */
  contrast: (first: Rgba, second: Rgba) => number;
  hex: (color: Rgba) => string;
  /** A text's minimum as WCAG 2 measures it: 4.5:1, or 3:1 for large text (24px, or 18.66px bold). */
  minimum: (style: CSSStyleDeclaration) => number;
};
/** The page once injectContrastMaths has put `contrastMaths` in it. */
export type ContrastPage = { contrastMaths: ContrastMaths };

/** Puts the contrast maths in the page's document once; a new load gets its own. */
export async function injectContrastMaths(page: Page) {
  await page.evaluate(() => {
    if ("contrastMaths" in window) return;
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    const pixels = new Map<string, Rgba>();
    const pixel = (color: string): Rgba => {
      const known = pixels.get(color);
      if (known) return known;
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      const painted = { r, g, b, a: a / 255 };
      pixels.set(color, painted);
      return painted;
    };
    const over = (top: Rgba, alpha: number, base: Rgba): Rgba => ({
      r: top.r * alpha + base.r * (1 - alpha),
      g: top.g * alpha + base.g * (1 - alpha),
      b: top.b * alpha + base.b * (1 - alpha),
      a: 1
    });
    const luminance = ({ r, g, b }: Rgba) => {
      const [red, green, blue] = [r, g, b].map((channel) => {
        const value = channel / 255;
        return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    const contrast = (first: Rgba, second: Rgba) => {
      const [lighter, darker] = [luminance(first), luminance(second)].sort((left, right) => right - left);
      return (lighter + 0.05) / (darker + 0.05);
    };
    const hex = ({ r, g, b }: Rgba) => `#${[r, g, b].map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("")}`;
    const minimum = (style: CSSStyleDeclaration) => {
      const size = Number.parseFloat(style.fontSize);
      return size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
    };
    (window as unknown as ContrastPage).contrastMaths = { pixel, over, contrast, hex, minimum };
  });
}

/** How many times a screen's finite animations and transitions are finished before one still running is a finding. */
export const FINISH_ROUNDS = 20;

/**
 * Finishes every finite animation and transition running on the page, or waiting out its delay, so its texts are read
 * in the colours they keep, at once: read part way, a text fading in or a dialog still opening has colours it never
 * keeps. Nothing is waited out: after finishing, a round waits for the page's next frame, in which the browser sends the
 * finished animations' events (transitionend, a dialog's next step) before its frame callbacks, so what those start is
 * finished in turn by the next round; what finishing one starts at the next style update (a colour's transitions on its
 * children, level by level) is finished in the same round. The rounds run in the page, one call, which ends as soon as a
 * round finds nothing running: a call to the page costs more than a round that finds nothing. (A page whose clock a
 * test holds, page.clock paused, would hold its frames too: no caller of this reads one.) An infinite animation (the
 * typing dots, a progress bar's slide) never ends and is left running, as is a bot face's glance (its irises'
 * transform: an animation the face starts, or a transition, one of an idle face's glances that never end, D-44), which
 * changes no colour. Answers nothing once none is left, else each still running after FINISH_ROUNDS rounds, a screen
 * that never settles. With `near`, only the animations of what that element shows are finished: its own, its
 * ancestors', its descendants' and those of anything drawn at its middle, where it is drawn at that round.
 */
export async function settledScreen(page: Page, near?: Locator): Promise<string[]> {
  return (near ?? page.locator(":root")).evaluate(async (element, { rounds, whole }) => {
    for (let round = 0; ; round += 1) {
      const rect = element.getBoundingClientRect();
      const drawn = new Set(whole ? [] : document.elementsFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
      const related = (node: Element | null) => whole || (node !== null && (node.contains(element) || element.contains(node) || drawn.has(node)));
      const runningNow = () => document.getAnimations().flatMap((animation) => {
        const effect = animation.effect as KeyframeEffect | null;
        if (!effect || effect.getComputedTiming().endTime === Infinity) return [];
        if (animation.playState !== "running" && !animation.pending) return [];
        const node = effect.target;
        if (!related(node)) return [];
        if (node?.classList.contains("mb-face__pupil") && !(animation instanceof CSSAnimation) && (!(animation instanceof CSSTransition) || animation.transitionProperty === "transform")) return [];
        const what = animation instanceof CSSTransition ? `${animation.transitionProperty} transition` : animation instanceof CSSAnimation ? `${animation.animationName} animation` : "an animation";
        return [{ animation, what: `${what} on ${node ? `${node.tagName.toLowerCase()}${[...node.classList].slice(0, 3).map((name) => `.${name}`).join("")}` : "nothing"}` }];
      });
      const found = runningNow();
      if (!found.length) return [];
      if (round >= rounds) return found.slice(0, 10).map(({ what }) => what);
      // A finished transition of an inherited property (a colour) starts one on each child that transitions it, which
      // the next style update starts: with reduced motion every element's transitions take 1 ms (JSKIT's material.css),
      // so a scheme change goes down the page one level of elements a frame. Each level is finished here as it starts,
      // reading the animations again (a style update), rather than one level a round. One that can't be finished
      // (paused at a rate of 0) is left running, and is a finding once the rounds are up.
      for (let pass = 0, now = found; now.length && pass < 200; pass += 1, now = runningNow()) {
        for (const { animation } of now) {
          try {
            animation.finish();
          } catch {
            // left running
          }
        }
      }
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    }
  }, { rounds: FINISH_ROUNDS, whole: !near });
}

/** Nothing when the screen's animations all finished, otherwise a finding naming each still running. */
export function stillAnimatingFindings(running: readonly string[]): string[] {
  if (running.length === 0) return [];
  return [`still animating after its animations were finished ${FINISH_ROUNDS} times, so its colours would be read part way: ${running.join("; ")}`];
}

/**
 * A text drawn straight on a drawing, with no background of its own or of its ancestors under it (the small screen's
 * "Off" on the drawn computer's glass): measured on the SVG shape drawn at its middle, the topmost one there, whose fill
 * must be opaque, rather than on its ancestors' backgrounds, which would put it on the page. Named by its words, with
 * why it is drawn so.
 */
export type DrawnOn = { text: string; why: string };

// Every text the page draws, measured against the background it is drawn on as WCAG 2 measures it (ContrastMaths,
// minimum). Text in a colour role the theme doesn't define, or defines for another surface, shows up here as text in
// nearly the colour of its background. Disabled controls are exempt, as in WCAG. Only `scope`'s texts when it is given,
// such as a dialog's: what lies under a dialog's scrim is read on its own screen. A text `drawnOn` names is measured on
// the drawing under it (DrawnOn), and is a finding when no opaque shape is drawn there.
export async function unreadableText(page: Page, scope: Locator = page.locator("body"), drawnOn: readonly DrawnOn[] = []): Promise<string[]> {
  await injectContrastMaths(page);
  return scope.evaluate((root, onDrawing) => {
    const { pixel, over, contrast, hex, minimum } = (window as unknown as ContrastPage).contrastMaths;
    // Each element's own opacity and background, read once: every text below it walks the same ancestors.
    const layered = new Map<Element, { opacity: number; background: Rgba }>();
    const layerOf = (element: Element) => {
      let layer = layered.get(element);
      if (!layer) {
        const style = window.getComputedStyle(element);
        layer = { opacity: Number(style.opacity), background: pixel(style.backgroundColor) };
        layered.set(element, layer);
      }
      return layer;
    };
    const exempt = "[disabled], [aria-disabled='true'], .v-btn--disabled, .v-input--disabled, .v-list-item--disabled, script, style, noscript, template";
    // Inputs that draw no text of their own.
    const TEXTLESS = new Set(["checkbox", "radio", "range", "color", "file", "hidden", "image"]);

    const findings = new Map<string, string>();
    const drawn = new Set(onDrawing);
    // The opaque fill of the topmost SVG shape drawn at `box`'s middle, or null.
    const drawingUnder = (box: DOMRect): Rgba | null => {
      const shape = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2).find((node) => node instanceof SVGGeometryElement);
      if (!shape) return null;
      const style = window.getComputedStyle(shape);
      const fill = pixel(style.fill);
      return fill.a >= 1 && Number(style.fillOpacity) >= 1 && Number(style.opacity) >= 1 ? fill : null;
    };
    // `text` as `element` draws it at `box`, in `color` at `ownOpacity` (a placeholder's own), against its background.
    const judge = (element: Element, box: DOMRect, text: string, color: string, ownOpacity: number) => {
      // The text's own opacity is every ancestor's; its background is the backgrounds behind it, down to the first
      // opaque one, over the white page, or the drawing under it for a text drawn on one.
      let opacity = ownOpacity;
      const layers: Rgba[] = [];
      let opaque = false;
      for (let current: Element | null = element; current; current = current.parentElement) {
        const layer = layerOf(current);
        opacity *= layer.opacity;
        if (opaque) continue;
        if (layer.background.a > 0) layers.push(layer.background);
        opaque = layer.background.a >= 1;
      }
      // Not drawn yet, such as a label before its transition.
      if (opacity < 0.01) return;
      let background: Rgba = { r: 255, g: 255, b: 255, a: 1 };
      if (drawn.has(text)) {
        const drawing = drawingUnder(box);
        if (!drawing) {
          findings.set(text, `"${text.slice(0, 60)}" is said to be drawn on a drawing, but no opaque shape is drawn under it`);
          return;
        }
        background = drawing;
      } else {
        for (const layer of layers.reverse()) background = over(layer, layer.a, background);
      }

      const style = window.getComputedStyle(element);
      const painted = pixel(color);
      const foreground = over(painted, painted.a * opacity, background);
      const ratio = contrast(foreground, background);
      if (ratio < minimum(style)) {
        findings.set(text, `"${text.slice(0, 60)}" ${ratio.toFixed(2)}:1, ${hex(foreground)} on ${hex(background)}`);
      }
    };
    const shown = (element: Element, box: DOMRect) => !element.closest(exempt) && box.width >= 1 && box.height >= 1
      && element.checkVisibility({ checkVisibilityCSS: true, visibilityProperty: true });

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = String(node.textContent || "").replace(/\s+/gu, " ").trim();
      const element = node.parentElement;
      if (!text || !element || findings.has(text)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      if (shown(element, box)) judge(element, box, text, window.getComputedStyle(element).color, 1);
    }
    // A field's value, or its placeholder while it shows one, is no text node: each is read from the field.
    for (const field of root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")) {
      if (field instanceof HTMLInputElement && TEXTLESS.has(field.type)) continue;
      const value = field.value.replace(/\s+/gu, " ").trim();
      const placeholder = field.placeholder.replace(/\s+/gu, " ").trim();
      const text = value || (field.matches(":placeholder-shown") ? placeholder : "");
      const box = field.getBoundingClientRect();
      if (!text || findings.has(text) || !shown(field, box)) continue;
      if (value) {
        judge(field, box, text, window.getComputedStyle(field).color, 1);
      } else {
        const style = window.getComputedStyle(field, "::placeholder");
        judge(field, box, text, style.color, Number(style.opacity));
      }
    }
    return [...findings.values()];
  }, drawnOn.map((entry) => entry.text));
}

/** Every text of the page, or of `scope`, below its contrast minimum (unreadableText), read once the screen has settled (settledScreen). */
export async function unreadableTextOnceSettled(page: Page, scope?: Locator, drawnOn: readonly DrawnOn[] = []): Promise<string[]> {
  return [...stillAnimatingFindings(await settledScreen(page)), ...(await unreadableText(page, scope, drawnOn))];
}

/** No text of the page, or of `scope`, below its contrast minimum. Soft, so one run lists every screen's. */
export async function expectReadable(page: Page, where: string, scope?: Locator, drawnOn: readonly DrawnOn[] = []) {
  expect.soft(await unreadableTextOnceSettled(page, scope, drawnOn), `${where}: text below its contrast minimum`).toEqual([]);
}

/**
 * Ends every click's ripple on the page at once, as Vuetify's own last timer ends it, about 600 ms after the click: its
 * container is taken out of the control it was drawn in, and a control that had no position of its own before its
 * ripples gets it back once none is left (Vuetify's ripple directive, hide). A ripple is the click's decoration, never
 * part of the screen at rest, and is never waited out. Vuetify's timers, still to run, find it gone and leave it so.
 */
async function endRipples(page: Page) {
  await page.evaluate(() => {
    for (const container of document.querySelectorAll(".v-ripple__container")) {
      const control = container.parentElement;
      container.remove();
      if (control?.dataset.previousPosition && !control.getElementsByClassName("v-ripple__animation").length) {
        control.style.position = control.dataset.previousPosition;
        delete control.dataset.previousPosition;
      }
    }
  });
}

/**
 * Runs `check` in light and dark at each width, the page following each in place, as Mercbot follows the system's
 * scheme while it runs (main.js) and its layout the window's width: the app is seen to show the scheme before anything
 * is read, so a dark check never reads light again. Ends in light at the computer's width.
 *
 * The pointer leaves the page first, and every tooltip is seen closed: the click that opened the screen leaves it
 * resting on a control, whose tooltip (MercbotTooltip, 330 ms after hovering) opened part way through a read when a
 * resize brought that control back under it, and a tooltip's overlay, as big as the window, hides every text from axe
 * (bgOverlap). A person reads a screen with the pointer at rest away from its controls. The ripple of that click is
 * ended (endRipples): axe takes its circle at its whole size, not cut to its control, so a list item's covers the items
 * above it, which it is drawn over (bgOverlap, Your account's sections on a fast machine).
 */
export async function inEachSchemeAndWidth(page: Page, check: (where: string) => Promise<void>, widths: readonly number[] = WIDTHS) {
  await page.mouse.move(-1, -1);
  await expect(page.getByRole("tooltip"), "no tooltip is left open").toHaveCount(0);
  await endRipples(page);
  for (const colorScheme of SCHEMES) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator(".v-application").first(), `the app shows ${colorScheme}`).toHaveClass(new RegExp(`\\bv-theme--(?:[a-z]+-)*${colorScheme}\\b`, "u"));
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await check(`${colorScheme} ${width}px`);
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: WIDTHS[WIDTHS.length - 1], height: 900 });
}
