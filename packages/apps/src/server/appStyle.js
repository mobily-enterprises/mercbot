import { createHash } from "node:crypto";
import { createRequire } from "node:module";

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
 * Checks an app's CSS. Returns { errors } (each { path, message }) and, when it's fine, the CSS
 * as written (stored with the app; scoped when served).
 * With `rails`, as on every save of an app, it also refuses the platform's parts, colours of the app's own and !important.
 */
export function checkStyle(css, { rails = false } = {}) {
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
    }
  });
  return errors.length ? { errors } : { errors: [], css };
}

// The app's CSS fenced to its own area, `[data-app-style="<appId>"]`, with its own animation and
// font names. Cached by app and content.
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
