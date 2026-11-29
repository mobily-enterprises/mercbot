import { BOT_COLOURS, ONBOARDING_BLACK, ON_IDENTITY } from "@/theme/palettes.js";

// Both the onboarding black and the palette's black count as black.
export function isBlack(color) {
  return !color || [ONBOARDING_BLACK, BOT_COLOURS.Black].includes(color.toUpperCase());
}

// Chosen options take the bot's colour; black bots use the link blue. onChoiceColor is the text on it.
export function choiceColor(color) {
  return isBlack(color) ? "rgb(var(--v-theme-link))" : color;
}
export function onChoiceColor(color) {
  return isBlack(color) ? "rgb(var(--v-theme-on-link))" : ON_IDENTITY;
}

// WCAG 2's minimum contrast for text.
const TEXT_CONTRAST = 4.5;

// A #rrggbb colour's red, green and blue mixed towards black or white by `amount`, 0 to 1; null for any other value.
function mixedChannels(color, toward, amount) {
  const hex = String(color || "").replace("#", "");
  if (!/^[0-9a-f]{6}$/iu.test(hex)) return null;
  const target = toward === "white" ? 255 : 0;
  return [0, 2, 4].map((at) => Math.round(parseInt(hex.slice(at, at + 2), 16) * (1 - amount) + target * amount));
}

const hexOf = (channels) => `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`.toUpperCase();

// WCAG 2's relative luminance of a #rrggbb colour, and the contrast of two.
function luminance(color) {
  const [r, g, b] = mixedChannels(color, "black", 0)
    .map((channel) => channel / 255)
    .map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrastRatio(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

// `color` mixed towards black or white by the least step of 5% that gives it 4.5:1 against `against`: the colour
// itself when it already does (or is no #rrggbb colour), and the last step, black or white itself, when none does.
function readableAgainst(color, against, toward) {
  if (!mixedChannels(color, toward, 0)) return color;
  let mixed = color;
  for (let step = 0; step <= 20; step += 1) {
    mixed = hexOf(mixedChannels(color, toward, step / 20));
    if (contrastRatio(mixed, against) >= TEXT_CONTRAST) break;
  }
  return mixed;
}

// The accent is the bot's colour, or black: the scheme's inverse surface, which is near-black in light and
// near-white in dark. `colors` is the light or dark scheme's colours. Text is drawn in the accent (a back link, a text
// button, a link to Settings) and on it (a button's label), so the bot's colour keeps its hue at the tone the scheme
// reads: darkened in light, or lightened in dark, by the least that gives it 4.5:1 on the scheme's
// surface-container-highest, the surface nearest to it, and so on every surface; on it, white in light, and in dark
// the bot's colour darkened to 4.5:1 on it, as Material 3's dark primary has a dark label. As they were, Amber and
// Green read 1.8:1 on the light scheme's surface-container-highest, and a teal 4.30:1 on the dark scheme's surface.
export function resolveAccent({ botColor, accentSetting, colors, dark }) {
  if (accentSetting === "black" || isBlack(botColor)) {
    return { primary: colors["inverse-surface"], onPrimary: colors["inverse-on-surface"] };
  }
  const primary = readableAgainst(botColor, colors["surface-container-highest"], dark ? "white" : "black");
  return { primary, onPrimary: dark ? readableAgainst(botColor, primary, "black") : ON_IDENTITY };
}

// A bot's own avatar colour, as the bot was given it: black bots render near-white in dark.
export function resolveBotColor(botColor, colors) {
  if (isBlack(botColor)) return { primary: colors["inverse-surface"], onPrimary: colors["inverse-on-surface"] };
  return { primary: botColor, onPrimary: ON_IDENTITY };
}

// A bot's colour mixed towards black or white, e.g. its name label in a group.
export function mixColor(color, toward, amount) {
  const channels = mixedChannels(color, toward, amount);
  return channels ? `rgb(${channels.join(", ")})` : color;
}
