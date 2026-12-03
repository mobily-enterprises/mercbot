import { AVATAR_INK, BRAND_ORANGE, ON_IDENTITY } from "@/theme/palettes.js";
import { isBlack } from "./accent.js";
import { n, shapeById } from "./avatarShapes.js";

// A tiny bot (D-229): wherever a mark too small for a bot's own face draws a little figure with eyes (the "seen" mark
// on a message, a bot mentioned in a reply, the bot and reaction icons), it is a small cloud, the bots' cumulus (D-44),
// with two big manga eyes: tall glossy eyes with a dark iris, a large and a small highlight and a lash, each white half
// of the cloud's height, so a 16px mark still shows two shining eyes. Never a ball, never two plain dots. The icons drawn in
// one colour are the same tiny cloud (src/theme/icons.js).

const CLOUD = shapeById("cloud");
// The eyes' centres and sizes in the cloud's 100×100 box: as big as the cloud's body leaves room for.
const EYES = Object.freeze([35, 65]);
const EYE_Y = 58;
const WHITE = { rx: 14, ry: 18.5 };
const IRIS = { rx: 9.4, ry: 13.4, dy: 3.4 };
/** The part of the box the cloud fills, so the tiny mark is all cloud. */
export const TINY_CLOUD_VIEWBOX = "5 14 90 74";

/** One big manga eye at x: its white, iris, the cloud's colour glinting low in the iris, two highlights and an outer lash. */
function eye(x, color, lashColor) {
  const out = x < 50 ? -1 : 1;
  const top = EYE_Y - WHITE.ry;
  return [
    { tag: "ellipse", part: "white", attrs: { cx: x, cy: EYE_Y, rx: WHITE.rx, ry: WHITE.ry, fill: ON_IDENTITY } },
    { tag: "ellipse", part: "iris", attrs: { cx: x, cy: EYE_Y + IRIS.dy, rx: IRIS.rx, ry: IRIS.ry, fill: AVATAR_INK } },
    { tag: "ellipse", part: "glint", attrs: { cx: x + 0.6, cy: n(EYE_Y + IRIS.dy + IRIS.ry * 0.6), rx: 5.4, ry: 3, fill: color, opacity: 0.9 } },
    { tag: "ellipse", part: "highlight", attrs: { cx: x - 3.4, cy: EYE_Y - 1.6, rx: 5.2, ry: 6.4, fill: ON_IDENTITY } },
    { tag: "circle", part: "sparkle", attrs: { cx: x + 4, cy: EYE_Y + 8, r: 2.6, fill: ON_IDENTITY } },
    {
      tag: "path",
      part: "lash",
      attrs: {
        // From the top of the eye out to a flick past its outer corner: never across the inner corner, where two
        // lashes would meet as a pair of glasses.
        d: `M${n(x - 3 * out)} ${n(top + 0.6)} Q${n(x + WHITE.rx * out)} ${n(top - 1.6)} ${n(x + (WHITE.rx + 3.6) * out)} ${n(EYE_Y - 9.5)}`,
        fill: "none",
        stroke: lashColor,
        "stroke-width": 4.2,
        "stroke-linecap": "round"
      }
    }
  ];
}

/**
 * A tiny cloud's parts, as SVG elements in drawing order, in the box TINY_CLOUD_VIEWBOX names: the cumulus in `color`,
 * then two big manga eyes. The lash is ink, or white on a black cloud.
 * @param {string} [color] the cloud's colour: a bot's, else Mercbot's own orange
 */
export function tinyCloudParts(color = BRAND_ORANGE) {
  const fill = color || BRAND_ORANGE;
  const lashColor = isBlack(fill) ? ON_IDENTITY : AVATAR_INK;
  const body = CLOUD.parts.map((part) => ({ tag: part.tag, part: "body", attrs: { ...part.attrs, fill } }));
  return [...body, ...EYES.flatMap((x) => eye(x, fill, lashColor))];
}

const attribute = (value) => String(value).replace(/[&<>"']/gu, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

/**
 * The tiny cloud as SVG markup, for a place drawn from HTML (a mention in a bot's reply). Decorative unless `label`.
 * @param {{ color?: string, size?: number, label?: string, className?: string }} [options]
 */
export function tinyCloudMarkup({ color, size = 14, label = "", className = "mb-tiny-cloud" } = {}) {
  const named = label ? `role="img" aria-label="${attribute(label)}"` : 'aria-hidden="true"';
  const parts = tinyCloudParts(color)
    .map(({ tag, attrs }) => `<${tag} ${Object.entries(attrs).map(([key, value]) => `${key}="${attribute(value)}"`).join(" ")}/>`)
    .join("");
  return `<svg class="${attribute(className)}" width="${size}" height="${size}" viewBox="${TINY_CLOUD_VIEWBOX}" ${named}>${parts}</svg>`;
}
