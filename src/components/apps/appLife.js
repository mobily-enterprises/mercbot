import { Blend, Hct, argbFromHex, hexFromArgb } from "@material/material-color-utilities";

// A list item's life indicator (D-171, amended): its colour says how urgent the thing is, from the days it has left,
// because days are what people read ("2 days left"), so the same words are always the same colour; its arc shows the
// share of its life left. Four bands, one fact each:
//   fresh  4 days or more left                  green
//   near   2 or 3 days left                     amber
//   soon   its last day ("Use today") or 1 left the scheme's error red, a short arc at least
//   past   after its last day ends              a full error disc with an on-error "!", the heaviest mark on screen
// Without days, the share used picks the band: under half fresh, under three quarters near, under all of it soon, all
// of it past. Green and amber are Material's custom colours harmonized toward the app's own (a grey app has no hue to
// lean toward), drawn in HCT at the tones the scheme draws `error` at for words (40 light, 80 dark), so they meet WCAG AA
// on the app's surfaces whatever the hue; a ring, a graphic needing WCAG's 3:1, is lighter in light (tone 52) so amber
// reads as amber rather than brown. Its track is the band's hue at a container's tone, quieter in dark (lower tone and
// chroma), so it reads as lightly as in light.

/** Material's green and amber custom colours, as HCT hue and chroma. */
const GREEN = Object.freeze({ hue: 145, chroma: 48 });
const AMBER = Object.freeze({ hue: 72, chroma: 64 });
/** The tones its words, its ring and its track are drawn at, in light and dark. */
const TONES = Object.freeze({ light: { words: 40, ring: 52, track: 90 }, dark: { words: 80, ring: 80, track: 17 } });
/** The most chroma a track has: enough to tint it, never to compete with its arc (less in dark, where it would). */
const TRACK_CHROMA = Object.freeze({ light: 24, dark: 8 });
/** A colour with less chroma than this has no hue for the anchors to lean toward. */
const ACHROMATIC = 5;
/** The least arc a thing not yet past its life shows: its last day is a short red arc, never an empty ring. */
export const LAST_DAY_ARC = 0.1;

/**
 * The band of a thing's life: by its days left when it has them (negative once past), else by the share used; null
 * without a clock.
 * @param {number | null} used
 * @param {number | null} days
 */
export function lifeBand(used, days) {
  if (Number.isFinite(days)) {
    if (days < 0) return "past";
    if (days <= 1) return "soon";
    return days <= 3 ? "near" : "fresh";
  }
  if (!Number.isFinite(used)) return null;
  if (used >= 1) return "past";
  if (used >= 0.75) return "soon";
  return used >= 0.5 ? "near" : "fresh";
}

const numberOr = (value) => (value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));

/**
 * The scale of an app's scheme: `(used, days?) => { color, ring, track, mark, used, band }`, `color` for its words,
 * `ring` for its arc (and the past disc), `track` for the rest of its ring, `mark` the past disc's "!" (else null),
 * `used` clamped to 0..1, `band` as lifeBand; without a clock (no used) the scheme's neutral roles.
 * @param {Record<string, string>} colors The app's scheme's roles, as Vuetify's theme has them ("#rrggbb").
 * @param {boolean} dark
 */
export function lifeScale(colors, dark) {
  const primary = argbFromHex(colors.primary);
  const chromatic = Hct.fromInt(primary).chroma >= ACHROMATIC;
  const anchor = ({ hue, chroma }) => {
    const hct = Hct.from(hue, chroma, 50);
    return chromatic ? Hct.fromInt(Blend.harmonize(hct.toInt(), primary)) : hct;
  };
  const tones = dark ? TONES.dark : TONES.light;
  const trackChroma = dark ? TRACK_CHROMA.dark : TRACK_CHROMA.light;
  const red = Hct.fromInt(argbFromHex(colors.error));
  const shades = (from) => {
    const at = (tone, chroma = from.chroma) => hexFromArgb(Hct.from(from.hue, chroma, tone).toInt());
    return { color: at(tones.words), ring: at(tones.ring), track: at(tones.track, Math.min(from.chroma, trackChroma)) };
  };
  const BANDS = {
    fresh: shades(anchor(GREEN)),
    near: shades(anchor(AMBER)),
    soon: { color: colors.error, ring: colors.error, track: shades(red).track },
    past: { color: colors.error, ring: colors.error, track: colors.error }
  };
  return (usedValue, daysValue = null) => {
    const used = numberOr(usedValue);
    if (used === null) return { color: colors["on-surface-variant"], ring: colors["outline-variant"], track: colors["outline-variant"], mark: null, used: null, band: null };
    const band = lifeBand(used, numberOr(daysValue));
    return { ...BANDS[band], mark: band === "past" ? colors["on-error"] : null, used: Math.min(1, Math.max(0, used)), band };
  };
}

/**
 * How much of its life a thing has left, 0 to 1, to three places (an arc's length): none once past it, at least the
 * last day's short arc before; null without a clock.
 */
export function lifeLeft(shade) {
  if (shade.used === null) return null;
  if (shade.band === "past") return 0;
  return Math.max(LAST_DAY_ARC, Math.round((1 - shade.used) * 1000) / 1000);
}
