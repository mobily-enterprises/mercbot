import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { boxedText } from "../shared/bodges.js";

const require = createRequire(import.meta.url);
// The CSS parsers, loaded at the first style checked or served, not with every server's start.
let parsers;
const cssParsers = () => (parsers ??= { postcss: require("postcss"), selectorParser: require("postcss-selector-parser") });

// An app's own style sheet (owner, 2026-10-30: the Builder has complete freedom to make apps look
// totally different). It's ordinary CSS, with three fences, so an app restyles itself and nothing
// else:
// - every selector is scoped to the app's own area (`:root`, `html` and `body` mean that area); the
//   area paints only inside itself, so even fixed positioning can't cover Mercbot around it, and the area
//   itself takes nothing that undoes that fence or moves it (AREA_PROPERTY);
// - nothing is loaded from outside: images only as data URLs, fonts only from Google Fonts' file
//   host, no @import; so a style can't send what people type to someone else's server;
// - its animation and font names are its own, so they can't change Mercbot's.
// And the platform lays out an app's screens (D-170): its style never sets the width, margins or padding of the app's
// area, its screens' frame or its panes, which hold Material 3's layouts and keylines.
const MAX_CHARS = 60000;
const LAYOUT_PROPERTY = /^(?:(?:max-|min-)?(?:width|inline-size)|margin(?:-.+)?|padding(?:-.+)?)$/iu;
const LAYOUT = "the platform lays out an app's screens (its width, its panes and 16 px margins on a phone, 24 px wider), so an app's style never sets them: leave it out, and style what's inside a part instead.";

/** Whether a selector picks the app's area itself, or its screens' frame or panes, rather than something in a part. */
function picksLayout(selector) {
  const last = selector.trim().split(/\s*[\s>+~]\s*/u).at(-1) || "";
  return /^(?::root|html|body)$/iu.test(selector.trim()) || /\.app-(?:frame|pane)/u.test(last);
}
// The area's own fence (scopeStyle's `contain: paint; isolation: isolate`) comes before the app's rules, so the area
// itself takes nothing that would undo it (contain, isolation, display: contents, all), lift it out of its place or
// move it over Mercbot (position, inset, transforms, zoom, z-index), nor an animation that could move it.
const AREA_PROPERTY =
  /^(?:-[a-z]+-)?(?:all|contain|isolation|position|inset(?:-.+)?|top|left|right|bottom|transform|translate|scale|rotate|zoom|z-index|display|animation|animation-name)$/iu;
const AREA = "is the app's area itself, which stays where Mercbot puts it, painting only inside itself: leave it out, and style the parts inside it (.x-…) instead.";
const isAreaRoot = (node) =>
  (node?.type === "pseudo" && node.value.toLowerCase() === ":root") || (node?.type === "tag" && ["html", "body"].includes(node.value.toLowerCase()));

/** Whether a selector picks the app's area itself (scopeStyle makes `:root`, `html` and `body` the area): no combinator after it. */
function picksArea(selector) {
  const { selectorParser } = cssParsers();
  let area = false;
  selectorParser((selectors) => {
    selectors.each((each) => {
      if (isAreaRoot(each.first) && !each.nodes.some((node) => node.type === "combinator")) area = true;
    });
  }).processSync(selector.trim());
  return area;
}
const AT_RULES = new Set(["media", "supports", "container", "keyframes", "-webkit-keyframes", "font-face", "layer"]);
const DATA_IMAGE = /^data:image\/(png|jpeg|gif|webp|avif|svg\+xml)[;,]/iu;
const FONT_FILES = /^https:\/\/fonts\.gstatic\.com\//u;
const FORBIDDEN = /(expression\s*\(|javascript:|-moz-binding|behavior\s*:|\bsrc\s*\()/iu;

/** What a value loads: each url(), and each quoted address in an image-set(), which CSS reads as a url(). */
function urlsIn(value) {
  const urls = [];
  value.replace(/url\(\s*(['"]?)(.*?)\1\s*\)/giu, (_match, _quote, url) => urls.push(url.trim()));
  value.replace(/image-set\(((?:[^()]|\([^()]*\))*)\)/giu, (_match, inside) =>
    inside.replace(/url\([^()]*\)/giu, "").replace(/(['"])(.*?)\1/gu, (_string, _quote, url) => urls.push(url.trim())));
  return urls;
}

/** A value with its quoted texts taken out: an escape there is text, anywhere else it may spell a name (url). */
const outsideQuotes = (value) => value.replace(/(['"])(?:\\.|(?!\1).)*\1/gu, "");
const ESCAPED = "is written with an escape (\\), which CSS may read as a name such as url(): write it plainly, escapes only inside quoted text.";

/**
 * The rail on what a style may restyle (D-179): the platform's own parts (its buttons, cards, chips and every other
 * component, `.v-…`) and its colours are the platform's, so the app keeps every improvement they get, and dark mode. A
 * style colours what's inside its own parts from the theme's roles, `rgb(var(--v-theme-primary))`, never a colour of its
 * own, and never forces a rule with !important.
 */
const PLATFORM_PART = /\.v-[a-z]/u;
const OWN_COLOUR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(\s*(?!var\()/iu;
const PLATFORM_PARTS = "the platform draws its own parts (buttons, cards, chips, fields, lists, tables, progress bars), the Material 3 way in every app and in dark mode: leave them be, and style only what's inside your own parts, by their classes (.x-…).";
const THEME_COLOURS = "is a colour of the app's own: use the theme's colours, which follow its colour, the home's look and dark mode: rgb(var(--v-theme-primary)), rgba(var(--v-theme-on-surface), 0.6), --v-theme-primary-container, --v-theme-error and the rest.";

/**
 * What's behind an app's words stays faint (D-283; the owner, 7 Dec 2026, on pink paw prints that competed with a quiz's
 * text, and stayed too dark after "lighter"): a pattern or picture behind content is drawn at FAINTEST strength at most,
 * its colours' opacity times its rule's own. Any colour at 6% over the page's surface stays within 1.15:1 of it, black
 * over white the worst (1.14:1) and white over a dark surface less, so words keep their contrast (WCAG AA's 4.5:1 with
 * room to spare) in light and dark mode whatever the app's colour; at 8% black over white is 1.20:1. Measured where a
 * style can be read: an SVG's fills and strokes, the theme colours of a gradient over the app's area, and the rule's
 * opacity; a picture that can't be read (PNG, JPEG…) passes only faded by its rule.
 */
const FAINTEST = 0.06;
const FAINT = "what's behind content stays faint, at most 6% (a contrast of 1.15:1 with the page, in light and dark mode), so the words stay what people see.";
const BACKGROUND_PROPERTY = /^background(?:-image)?$/iu;
const SVG_IMAGE = /^data:image\/svg\+xml/iu;
const SHAPES = new Set(["path", "circle", "ellipse", "rect", "polygon", "polyline", "line", "text", "use", "image"]);
// Inside these an SVG defines things, drawn only where they're used.
const UNDRAWN = new Set(["defs", "mask", "clippath", "pattern", "lineargradient", "radialgradient", "symbol", "marker", "filter", "title", "desc"]);

/** An opacity as a number from 0 to 1 ("0.5", "50%"); `fallback` for none or what isn't one. */
function opacityOf(text, fallback = 1) {
  const value = String(text ?? "").trim();
  const number = Number.parseFloat(value);
  if (!value || !Number.isFinite(number)) return fallback;
  return Math.min(1, Math.max(0, value.endsWith("%") ? number / 100 : number));
}

/** How much of a colour shows: 0 for none or transparent, its alpha when it has one, else 1 (a name, a gradient's url). */
function paintAlpha(paint) {
  const value = String(paint ?? "").trim().toLowerCase();
  if (!value || value === "none" || value === "transparent") return 0;
  const hex = /^#([0-9a-f]{4}|[0-9a-f]{8})$/u.exec(value)?.[1];
  if (hex) return Number.parseInt(hex.length === 4 ? hex[3].repeat(2) : hex.slice(6), 16) / 255;
  const inside = /^(?:rgba?|hsla?)\((.*)\)$/u.exec(value)?.[1];
  if (inside) {
    const parts = inside.includes("/") ? [inside.split("/")[1]] : inside.split(",").slice(3);
    return parts.length && !/var\(/u.test(parts[0]) ? opacityOf(parts[0]) : 1;
  }
  return 1;
}

/** An SVG data URL's text, or null when it can't be read. */
function svgText(url) {
  const comma = url.indexOf(",");
  if (comma < 0) return null;
  const head = url.slice(0, comma);
  const body = url.slice(comma + 1);
  if (/;base64$/iu.test(head)) return Buffer.from(body, "base64").toString("utf8");
  try {
    return decodeURIComponent(body);
  } catch {
    return null;
  }
}

/** An SVG element's attributes and its style attribute's properties, by lowercase name. */
function svgAttributes(text) {
  const attributes = {};
  for (const [, name, , double, single] of text.matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/gu)) attributes[name.toLowerCase()] = double ?? single;
  for (const declaration of String(attributes.style || "").split(";")) {
    const [name, ...value] = declaration.split(":");
    if (name?.trim() && value.length) attributes[name.trim().toLowerCase()] = value.join(":").trim();
  }
  return attributes;
}

/**
 * The strongest any shape of an SVG is drawn: its fill's or stroke's alpha times their opacities and every group's
 * around it, fills inherited as SVG inherits them (black when none is said). Null when it can't be read, or it styles
 * itself with a <style> of its own.
 */
function svgStrength(url) {
  const svg = svgText(url);
  if (!svg || /<style[\s>]/iu.test(svg)) return null;
  const stack = [{ fill: "black", stroke: "none", fillOpacity: 1, strokeOpacity: 1, opacity: 1, undrawn: false }];
  let strongest = 0;
  for (const [, closing, rawName, attributeText, selfClosing] of svg.matchAll(/<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/gu)) {
    const name = rawName.toLowerCase();
    if (closing) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const around = stack.at(-1);
    const attributes = svgAttributes(attributeText);
    const here = {
      fill: attributes.fill ?? around.fill,
      stroke: attributes.stroke ?? around.stroke,
      fillOpacity: opacityOf(attributes["fill-opacity"], around.fillOpacity),
      strokeOpacity: opacityOf(attributes["stroke-opacity"], around.strokeOpacity),
      opacity: around.opacity * opacityOf(attributes.opacity),
      undrawn: around.undrawn || UNDRAWN.has(name)
    };
    if (SHAPES.has(name) && !here.undrawn) {
      const fill = name === "line" ? 0 : name === "image" ? 1 : paintAlpha(here.fill) * here.fillOpacity;
      strongest = Math.max(strongest, fill * here.opacity, paintAlpha(here.stroke) * here.strokeOpacity * here.opacity);
    }
    if (!selfClosing) stack.push(here);
  }
  return strongest;
}

/** The strongest colour of a gradient: a theme colour's alpha (rgba(var(--v-theme-primary), 0.05)), or any other's. */
function gradientStrength(value) {
  let strongest = 0;
  const colours = /\b(?:rgba?|hsla?)\((?:[^()]|\([^()]*\))*\)|#[0-9a-f]{3,8}\b|\bcurrentcolor\b/giu;
  for (const [colour] of value.matchAll(colours)) {
    const theme = /^rgba?\(\s*var\(--v-theme-[\w-]+\)\s*(?:,\s*(.+))?\)$/iu.exec(colour);
    const alpha = theme ? (theme[1] === undefined || /var\(/u.test(theme[1]) ? 1 : opacityOf(theme[1])) : paintAlpha(colour);
    strongest = Math.max(strongest, alpha);
  }
  return strongest;
}

/**
 * What a background declaration draws behind the app's words: its strength (0 to 1) and whether a picture in it
 * couldn't be measured; null when it draws no pattern or picture. A gradient counts over the app's area, the page;
 * on a part of the app's own it is that part's surface, whose words take its on-colour.
 */
function backdropOf(decl) {
  if (!BACKGROUND_PROPERTY.test(decl.prop) || decl.parent?.type !== "rule") return null;
  const images = urlsIn(decl.value).filter((url) => DATA_IMAGE.test(url));
  const onArea = /gradient\(/iu.test(decl.value) && decl.parent.selectors.some(picksArea);
  if (!images.length && !onArea) return null;
  const measured = images.map((url) => (SVG_IMAGE.test(url) ? svgStrength(url) : null));
  const strongest = Math.max(0, ...measured.filter((value) => value !== null), onArea ? gradientStrength(decl.value) : 0);
  let faded = 1;
  decl.parent.walkDecls(/^opacity$/iu, (opacity) => {
    faded = opacityOf(opacity.value);
  });
  return { strength: strongest * faded, unmeasured: measured.includes(null) && faded > FAINTEST };
}

/** Why a background is refused for drawing too strongly behind the app's words, or null when it's faint. */
function backdropProblem(decl) {
  const backdrop = backdropOf(decl);
  if (!backdrop) return null;
  if (backdrop.unmeasured) {
    return `"${decl.prop}" draws a picture behind the app's words whose strength can't be measured: ${FAINT} Draw it as an SVG whose colours are at 6% or less, or give its rule opacity: 0.06 or less.`;
  }
  if (backdrop.strength <= FAINTEST + 1e-9) return null;
  return `"${decl.prop}" draws a pattern behind the app's words at ${Math.round(backdrop.strength * 100)}% strength: ${FAINT} ` +
    "Draw its colours at 6% or less, such as fill-opacity='0.06' in an SVG or rgba(var(--v-theme-primary), 0.06), and say the numbers when asked to make it lighter.";
}

// What makes a control look tappable (D-283): its container, border, colours, size and weight of words, all the
// platform's; where it sits (margins, alignment) stays the app's.
const CONTROL_LOOK = /^(?:border(?:-.+)?|background(?:-.+)?|box-shadow|outline(?:-.+)?|color|opacity|font-size|font-weight|text-decoration(?:-.+)?|padding(?:-.+)?|height|min-height|appearance|visibility|display|filter)$/iu;

/** The kind of control a selector restyles by one of the app's control classes (`controls`: class → kind), or null. */
function controlIn(selector, controls) {
  for (const [, name] of selector.matchAll(/\.x-([a-z][a-z0-9-]*)/gu)) if (controls.has(name)) return controls.get(name);
  return null;
}

/**
 * Checks an app's CSS. Returns { errors } (each { path, message }) and, when it's fine, the CSS
 * as written (stored with the app; scoped when served).
 * With `rails`, as on every save of an app, it also refuses the platform's parts, colours of the app's own and !important.
 * `texts` are the class names of the app's text parts when the Builder changed its style: a box round one is a callout.
 */
export function checkStyle(css, { rails = false, controls = new Map(), texts = new Set() } = {}) {
  if (css === undefined || css === null || css === "") return { errors: [], css: "" };
  if (typeof css !== "string") return { errors: [{ path: "style", message: "is the app's CSS, as text." }] };
  if (css.length > MAX_CHARS) return { errors: [{ path: "style", message: `at most ${MAX_CHARS} characters.` }] };
  let root;
  try {
    root = cssParsers().postcss.parse(css);
  } catch (error) {
    return { errors: [{ path: "style", message: `CSS doesn't parse (line ${error.line ?? "?"}): ${error.reason || error.message}` }] };
  }
  const errors = [];
  const fail = (node, message) => errors.push({ path: `style (line ${node.source?.start?.line ?? "?"})`, message });
  root.walkAtRules((rule) => {
    if (!AT_RULES.has(rule.name.toLowerCase())) {
      fail(
        rule,
        `@${rule.name} isn't allowed in an app's style` +
          `${rule.name === "import" ? ": nothing is loaded from outside; for fonts, use @font-face with fonts.gstatic.com" : ""}.`
      );
    }
  });
  root.walkDecls((decl) => {
    if (FORBIDDEN.test(decl.value) || FORBIDDEN.test(decl.prop)) fail(decl, `"${decl.prop}: ${decl.value.slice(0, 60)}" isn't allowed.`);
    if (/\\/u.test(outsideQuotes(decl.value)) || /\\/u.test(decl.prop)) fail(decl, `"${decl.prop}: ${decl.value.slice(0, 60)}" ${ESCAPED}`);
    const inKeyframes = decl.parent?.parent?.type === "atrule" && /keyframes$/iu.test(decl.parent.parent.name);
    if (rails && OWN_COLOUR.test(decl.value) && !inKeyframes) fail(decl, `"${decl.prop}: ${decl.value.slice(0, 60)}" ${THEME_COLOURS}`);
    const backdrop = rails && !inKeyframes ? backdropProblem(decl) : null;
    if (backdrop) fail(decl, backdrop);
    if (rails && decl.important) fail(decl, `"${decl.prop}: … !important" fights the platform's own styles: leave !important out, and style your own parts.`);
    const layout = decl.parent?.type === "rule" && LAYOUT_PROPERTY.test(decl.prop) ? decl.parent.selectors.find(picksLayout) : null;
    if (layout) fail(decl, `"${layout.trim()} { ${decl.prop} }": ${LAYOUT}`);
    const area = decl.parent?.type === "rule" && AREA_PROPERTY.test(decl.prop) ? decl.parent.selectors.find(picksArea) : null;
    if (area) fail(decl, `"${area.trim()} { ${decl.prop} }" ${AREA}`);
    const inFontFace = decl.parent?.type === "atrule" && decl.parent.name.toLowerCase() === "font-face";
    for (const url of urlsIn(decl.value)) {
      if (DATA_IMAGE.test(url)) continue;
      if (inFontFace && decl.prop.toLowerCase() === "src" && FONT_FILES.test(url)) continue;
      fail(
        decl,
        `url(${url.slice(0, 60)}) can't be loaded: use a data:image URL (an SVG works well), ` +
          "or a font file from https://fonts.gstatic.com in @font-face."
      );
    }
  });
  root.walkRules((rule) => {
    if (rule.parent?.type === "atrule" && /keyframes$/iu.test(rule.parent.name)) return;
    for (const selector of rule.selectors) {
      if (/^\s*[>+~]/u.test(selector)) fail(rule, `"${selector}" starts with a combinator; start from a part of the app.`);
      if (rails && PLATFORM_PART.test(selector)) fail(rule, `"${selector.trim()}" restyles one of the platform's parts: ${PLATFORM_PARTS}`);
      const control = rails ? controlIn(selector, controls) : null;
      const looks = control ? rule.nodes.filter((node) => node.type === "decl" && CONTROL_LOOK.test(node.prop)).map((node) => node.prop) : [];
      if (looks.length) {
        fail(rule, `"${selector.trim()}" restyles a ${control} (${looks.join(", ")}): a control keeps the platform's shape, a filled or outlined container (and a select's ▾), ` +
          'so people can see it can be tapped. Leave its look to the platform and choose its kind instead: "emphasis" for a button, a select for a choice among many.');
      }
      const boxed = rails && texts.size ? boxedText(selector, rule.nodes.filter((node) => node.type === "decl").map((node) => node.prop), texts) : null;
      if (boxed) fail(rule, boxed);
    }
  });
  return errors.length ? { errors } : { errors: [], css };
}

// The app's CSS fenced to its own area, `[data-app-style="<appId>"]`, with its own animation and
// font names. Cached by app and content.
// readable-check: allow no-process-state - per-process: a cache of fenced CSS built from each app's content
const cache = new Map();
export function scopeStyle(appId, css) {
  if (!css) return "";
  const key = `${appId}:${createHash("sha1").update(css).digest("hex")}`;
  if (cache.has(key)) return cache.get(key);
  const scope = `[data-app-style="${appId}"]`;
  const own = (name) => `a${appId}-${name}`.replace(/[^\w-]/gu, "");
  const { postcss, selectorParser } = cssParsers();
  const root = postcss.parse(css);
  const animations = new Set();
  const fonts = new Set();
  root.walkAtRules((rule) => {
    if (/keyframes$/iu.test(rule.name)) {
      animations.add(rule.params.trim());
      rule.params = own(rule.params.trim());
    }
  });
  root.walkAtRules("font-face", (rule) => rule.walkDecls(/^font-family$/iu, (decl) => {
    const name = decl.value.trim().replace(/^['"]|['"]$/gu, "");
    fonts.add(name);
    decl.value = `"${own(name)}"`;
  }));
  const scoper = selectorParser((selectors) => {
    selectors.each((selector) => {
      const first = selector.first;
      const isRoot = isAreaRoot(first);
      const attribute = selectorParser.attribute({
        attribute: "data-app-style",
        operator: "=",
        value: appId,
        quoteMark: '"',
        raws: { value: `"${appId}"` }
      });
      if (isRoot) {
        first.replaceWith(attribute);
      } else {
        selector.prepend(selectorParser.combinator({ value: " " }));
        selector.prepend(attribute);
      }
    });
  });
  root.walkRules((rule) => {
    if (rule.parent?.type === "atrule" && /keyframes$/iu.test(rule.parent.name)) return;
    rule.selectors = rule.selectors.map((selector) => scoper.processSync(selector.trim()));
  });
  root.walkDecls((decl) => {
    const prop = decl.prop.toLowerCase();
    if ((prop === "animation" || prop === "animation-name") && animations.size) {
      decl.value = decl.value
        .split(",")
        .map((part) => part.replace(/[\w-]+/gu, (word) => (animations.has(word) ? own(word) : word)))
        .join(",");
    }
    if (
      (prop === "font-family" || prop === "font") &&
      fonts.size &&
      !(decl.parent?.type === "atrule" && decl.parent.name === "font-face")
    ) {
      for (const name of fonts) {
        decl.value = decl.value
          .replaceAll(`"${name}"`, `"${own(name)}"`)
          .replaceAll(`'${name}'`, `"${own(name)}"`)
          .replace(new RegExp(`(^|,\\s*)${name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?=\\s*(,|$))`, "gu"), `$1"${own(name)}"`);
      }
    }
  });
  const out = `${scope} { contain: paint; isolation: isolate; }\n${root.toString()}`;
  if (cache.size > 500) cache.clear();
  cache.set(key, out);
  return out;
}

/**
 * How strongly an app's style draws behind its words, as its save check measures it (D-283): the strongest pattern or
 * picture, `{ strength, unmeasured, most }`, or null when it draws none (or doesn't parse, which its save refuses).
 */
export function backdropStrength(css) {
  if (typeof css !== "string" || !css) return null;
  let root;
  try {
    root = cssParsers().postcss.parse(css);
  } catch {
    return null;
  }
  let found = null;
  root.walkDecls((decl) => {
    const backdrop = backdropOf(decl);
    if (!backdrop) return;
    const strength = Math.max(found?.strength ?? 0, backdrop.strength);
    found = { strength, unmeasured: Boolean(found?.unmeasured || backdrop.unmeasured), most: FAINTEST };
  });
  return found;
}
