import { BRAND_COLOR } from "./botPalette.js";
import { GENERAL } from "./templates.js";

// The home's main bot (D-122, D-169): the one every home has, made with the home's first need of it (its welcome, or a
// Builder asked for before anyone opened it), on Mercbot's general template, and never archived or removed. Until an
// owner or admin chooses another, it is the home's Builder too: "the first bot builds by default". It looks like
// Mercbot's logo: Mercbot's own cloud (the "mercbot" shape) in its orange (D-44).
export const MAIN_BOT = Object.freeze({ name: "Mercbot", color: BRAND_COLOR, shape: "mercbot", template: GENERAL.slug });
