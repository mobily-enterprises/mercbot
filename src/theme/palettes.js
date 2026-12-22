// Mercbot's content colours: who a bot, a home or an app is, and the artwork drawn for them.
// They are plain colours, used as they are in light and dark. Everything else on screen takes the Material roles of
// the theme (index.js), so nothing here is UI chrome.

// The bot palette, in the order the new bot dialog shows it. The server checks a bot's colour against the
// same list (packages/bots/src/server/botList.js; tests/server/botPalette.test.js keeps the two equal).
export const BOT_COLOURS = Object.freeze({
  Black: "#000000",
  Brown: "#A06B39",
  Red: "#FB2B3E",
  Orange: "#FD690F",
  Amber: "#F59312",
  Green: "#14C16F",
  Teal: "#13B7A2",
  Blue: "#1E86FC",
  Purple: "#8F59F9",
  Pink: "#F93498",
  Grey: "#959595"
});
export const BOT_PALETTE = Object.freeze(Object.entries(BOT_COLOURS).map(([name, color]) => ({ name, color })));

// The onboarding black: the first bot's colour, which counts as the palette's Black.
export const ONBOARDING_BLACK = "#1C1C1C";

// Mercbot's own orange (D-44): the logo's, and its special cloud's.
export const BRAND_ORANGE = "#FD690F";

// A computer, drawn without a colour of its own.
export const COMPUTER_GREY = "#9A9A9A";

// The colours an app's tile can take (its picture is drawn white on it, ON_IDENTITY): each at least 4.9:1 against white.
export const APP_COLOURS = Object.freeze([
  Object.freeze({ name: "Ink", value: "#1C1C1C" }),
  Object.freeze({ name: "Blue", value: "#1E5BD8" }),
  Object.freeze({ name: "Sky", value: "#0A6FB8" }),
  Object.freeze({ name: "Indigo", value: "#3F4FB8" }),
  Object.freeze({ name: "Teal", value: "#00796B" }),
  Object.freeze({ name: "Green", value: "#0B7A5B" }),
  Object.freeze({ name: "Olive", value: "#5A7A16" }),
  Object.freeze({ name: "Gold", value: "#8F6A00" }),
  Object.freeze({ name: "Amber", value: "#A15C00" }),
  Object.freeze({ name: "Orange", value: "#C24A0C" }),
  Object.freeze({ name: "Red", value: "#B3261E" }),
  Object.freeze({ name: "Rose", value: "#C2185B" }),
  Object.freeze({ name: "Purple", value: "#7E3FB2" }),
  Object.freeze({ name: "Plum", value: "#8E2C8E" }),
  Object.freeze({ name: "Brown", value: "#7A4E2D" }),
  Object.freeze({ name: "Slate", value: "#4A5B68" })
]);

// White drawn on an identity colour: a bot's eye whites and initial, an app's glyph, a home tile's initial.
export const ON_IDENTITY = "#FFFFFF";

// The paper behind pictures made for white: a bot's chart picture, an app's QR code, an app's logo picture.
export const PAPER = "#FFFFFF";

// Avatar art (D-44): the eyes' ink, the cheeks and tears, the weather clouds' own colours and the Builder's beanie.
export const AVATAR_INK = "#241B33";
export const AVATAR_BLUSH = "#FF6B8E";
export const AVATAR_TEAR = "#8FD3FF";
export const RAINBOW = Object.freeze(["#FF5A5F", "#FFB23D", "#7BD35B", "#3DA5FF"]);
export const SUN = "#FFC83D";
export const MOON = "#FFD54A";
export const BEANIE = Object.freeze({ yellow: SUN, blue: "#2D7FF9", red: "#F0435A" });

// A home's tile in the home switcher (D-36): its initial on one of these, picked from its name. Each gives the white
// initial (ON_IDENTITY) at least 4.5:1, WCAG's minimum for its text: the bot palette's red, orange, green, blue and
// pink are darkened by the least that does (3.81, 2.92, 2.36, 3.87 and 3.71:1 as they were).
export const HOME_TILES = Object.freeze(["#1C1C1C", "#A06B39", "#E42738", "#C5520C", "#0E874E", "#2B74D8", "#8E44AD", "#CE3C83"]);

// Chart series (D-35): a fixed categorical order, checked for colour-blind readers, stepped for the light and dark
// surfaces.
export const CHART_SERIES = Object.freeze({
  light: Object.freeze(["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948"]),
  dark: Object.freeze(["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#008300", "#9085e9", "#e66767"])
});

// The colours a person can give their apps (Apps → Look); the first is the apps' default.
export const APP_SWATCHES = Object.freeze(["#1C1C1C", "#1E5BD8", "#0B7A5B", "#7E3FB2", "#B3261E", "#A15C00"]);

// The first-run intro's picture: bots at work in windows under a blue sky.
export const INTRO_SCENE = Object.freeze({ skyFrom: "#E9F3FD", skyTo: "#81BEFD", dots: "#FFFFFF", window: "#FFFFFF", windowBar: "#EEF3F8", windowLine: "#E3EAF2" });

// The phone drawn in the front page's roles.
export const PHONE = "#1C1C1C";

// Amazing mode's rooms drawn as places (D-322, roomScenes.js): each scene's own colours, content like the bots' artwork.
// Each scene also colours the things drawn in it to be tapped (tappables.js): its door, computer, filing cabinet, clock,
// notice board and lamp, in its own style.
export const ROOM_SCENES = Object.freeze({
  neon: { skyFrom: "#0B0420", skyTo: "#3A0B5C", towers: "#160F33", towersFar: "#241552", pink: "#FF3FD8", cyan: "#29F1FF", floor: "#0E0824", rain: "#7FE7FF", car: "#6A4BE0", door: "#1A1240", doorFrame: "#0A0618", exit: "#3DFF9A", tv: "#120A2E", tvScreen: "#05030F", tvGlint: "#29F1FF", cabinet: "#1C1440", clock: "#120A2E", clockHand: "#29F1FF", board: "#1A0F3A", paper: "#FFE9FB", lampPole: "#3A2F66", lampShade: "#FFE08A" },
  kitchen: { wall: "#FFF1DC", tiles: "#F6D9B0", tileLine: "#EBC690", counter: "#B5683A", top: "#E9E2D6", pot: "#3E4A59", steam: "#FFFFFF", sky: "#BFE6FF", sun: SUN, leaf: "#3FA35B", floor: "#D9A877", door: "#C98B5E", doorFrame: "#A0673F", glass: "#BFE6FF", knob: SUN, tv: "#3E4A59", tvScreen: "#1C2533", tvGlint: "#FFFFFF", remote: "#2B323C", remoteButton: "#E42738", cabinet: "#E4A66E", cabinetLine: "#F0BE8C", clock: "#E42738", clockFace: "#FFFFFF", clockHand: "#2B323C", lampPole: "#3E4A59", lampShade: "#2E8B7A", lampBulb: "#FFE08A", board: "#F4F6F8", boardFrame: "#C9D0D8", paper: "#FFFFFF", pin: "#E42738", magnet: "#2B74D8" },
  garden: { skyFrom: "#9FD8FF", skyTo: "#E6F6FF", sun: SUN, hill: "#7CCB6B", hillFar: "#A9DE8F", grass: "#4FAE4F", petal: "#FF7AA8", petalAlt: "#FFD23D", stem: "#2E8B3E", cloud: "#FFFFFF", door: "#C8955E", doorFrame: "#8A5A3B", tv: "#3E4A59", tvScreen: "#1C2533", tvGlint: "#FFFFFF", cabinet: "#B5683A", cabinetLine: "#7A3F22", knob: SUN, clock: "#B9B2A6", clockFace: "#D9D2C4", clockHand: "#5B5246", board: "#D9A877", boardFrame: "#8A5A3B", lampPole: "#6E452C", lampShade: "#C9D6DF" },
  home: { wall: "#F3E6F7", stripe: "#EAD6F0", sofa: "#7E5BD6", sofaDark: "#6243B8", lamp: "#FFD98A", lampPole: "#5B4A6B", window: "#CFE9FF", frame: "#FFFFFF", floor: "#C99A6E", rug: "#F08FB1", door: "#8E5BC0", doorFrame: "#FFFFFF", cabinetLine: "#A77AD6", knob: SUN, tv: "#2B2533", tvScreen: "#14101A", tvGlint: "#FFFFFF", board: "#C99A6E", boardFrame: "#8A5A3B", paper: "#FFFFFF", pin: "#F08FB1", cabinet: "#8A5A3B", clock: "#8A5A3B", clockFace: "#FFF6E8", clockHand: "#3B2A1F", table: "#8A5A3B", remote: "#2B2533", remoteButton: "#F0435A" },
  studio: { wall: "#E8EEF6", shelf: "#9C6B45", book: Object.freeze(["#2B74D8", "#E42738", "#0E874E", "#FFB23D", "#8E44AD"]), window: "#CFE9FF", frame: "#FFFFFF", desk: "#B07A4F", screen: "#1C2533", glow: "#5BC8FF", floor: "#B9C4D2", cloud: "#FFFFFF", door: "#9C6B45", doorFrame: "#FFFFFF", glass: "#CFE9FF", knob: SUN, tv: "#2B3442", tvScreen: "#1C2533", tvGlint: "#5BC8FF", cabinet: "#B07A4F", cabinetLine: "#C99367", clock: "#2B3442", clockFace: "#FFFFFF", clockHand: "#2B3442", board: "#D9B48A", boardFrame: "#9C6B45", paper: "#FFFFFF", pin: "#E42738", lampPole: "#2B3442", lampShade: "#FFB23D" },
  // A quiet corner, two people's chat: warm walls, two armchairs, a plant, a closed door whose frosted glass shows
  // Mercbot's orange shape waiting outside.
  quiet: { wall: "#F6EBDD", skirting: "#E2CDB2", floor: "#B98B63", rug: "#E7B9A0", chair: "#3F7F86", chairDark: "#2F646A", leaf: "#3FA35B", leafDark: "#2E8B3E", pot: "#C7683F", door: "#8A5A3B", doorFrame: "#6E452C", glass: "#E8F1F6", knob: SUN, waiting: BRAND_ORANGE, frame: "#FFFFFF", window: "#CFE9FF", cabinet: "#8A5A3B", cabinetLine: "#A87452", board: "#D9B48A", boardFrame: "#6E452C", paper: "#FFFFFF", pin: "#C7683F", lampPole: "#6E452C", lampShade: "#FFE3B0" }
});
