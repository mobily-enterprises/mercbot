import { GENERAL } from "./templates.js";

// The home's main bot (D-122, D-169): the one every home has, made with the home's first need of it (its welcome, or a
// Builder asked for before anyone opened it), on Mercbot's general template, and never archived or removed. Until an
// owner or admin chooses another, it is the home's Builder too: "the first bot builds by default".
export const MAIN_BOT = Object.freeze({ name: "Mercbot", color: "#1C1C1C", template: GENERAL.slug });
