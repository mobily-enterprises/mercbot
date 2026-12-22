import { botFace } from "./chatView.js";
import { initialsOf } from "./messageAuthors.js";

// Amazing mode's rooms are places (D-322; the owner, 21 Dec 2026: "It needs to LOOK like a room, with the people in it"):
// each room is drawn as the scene its name suggests, with who's in it standing there. The scene comes from the room's
// name alone, so the same room always looks the same: software and code a neon city at night, cooking or a renovation a
// kitchen, plants a garden, family a living room, anything else a bright studio.
const SCENES = Object.freeze([
  ["neon", /\b(software|code|coding|build(ing)?|dev|developers?|app|apps|engineering|tech|hack|program+ing|cyber|website|api)\b/iu],
  ["kitchen", /\b(kitchen|cook(ing)?|recipes?|food|meals?|dinner|baking|renovation|renovating)\b/iu],
  ["garden", /\b(garden(ing)?|plants?|flowers?|outdoors?|yard|allotment|farm|nature|trees?)\b/iu],
  ["home", /\b(family|home|house|kids|parents|household|holidays?|friends)\b/iu]
]);

/** The scene a room's name suggests: "neon", "kitchen", "garden", "home" or "studio". */
export function sceneOf(title) {
  return SCENES.find(([, words]) => words.test(String(title || "")))?.[0] || "studio";
}

// A chat of two people is a quiet corner (the plan's 3.14, D-117): two armchairs, a plant, and a closed door with
// Mercbot's shape behind its glass, waiting outside, since he can't come in. Whatever its name, it's that scene.
export const QUIET_SCENE = "quiet";

/** The scene a chat is drawn as: a quiet corner for two people's chat, else the one its name suggests. */
export function sceneOfChat(chat, title) {
  return chat?.directPerson ? QUIET_SCENE : sceneOf(title);
}

// At most this many stand in the room; the rest are a "+n".
export const SCENE_PLACES = 6;

// Under this width a room is on a phone: its cast stands closer, smaller, and at most PHONE_PLACES of them (item 10).
export const PHONE_WIDTH = 600;
export const PHONE_PLACES = 4;

/**
 * What the cast takes across a phone, in px (MercbotRoomScene.vue's phone styles are these): Mercbot's spot, another
 * figure's, the "+n" and "+" spots, the gap between spots and the row's padding at each end.
 */
export const CAST_SPOTS = Object.freeze({ guide: 64, figure: 56, small: 48, gap: 6, pad: 8 });

/**
 * How many figures stand in a room scene `width` px wide: SCENE_PLACES on a wide screen; on a phone as many as fit
 * beside a "+n" and the "+" (so the "+" is always in view), at most PHONE_PLACES and at least one.
 */
export function castPlaces(width) {
  if (!(width > 0) || width >= PHONE_WIDTH) return SCENE_PLACES;
  const { guide, figure, small, gap, pad } = CAST_SPOTS;
  const fit = Math.floor((width - 2 * pad - guide + figure - 2 * small - gap) / (figure + gap));
  return Math.max(1, Math.min(PHONE_PLACES, fit));
}

/**
 * Whether a room shows as its 72 px band rather than its whole picture (item 10, plan-review gap 3): while the
 * composer has focus, while the person reads back through the chat, and always on a screen under 560 px tall or a phone
 * on its side (wider than tall and under 600 px tall), where the picture would leave no room for the conversation. A
 * size not known yet (0) is no reason.
 * @param {{ composing?: boolean, readingBack?: boolean, width?: number, height?: number }} now
 */
export function roomBanded({ composing = false, readingBack = false, width = 0, height = 0 }) {
  if (composing || readingBack) return true;
  if (!(height > 0)) return false;
  return height < 560 || (width > height && height < 600);
}

// The world a room is drawn in is 1200 px wide; a narrower screen sees its middle and can drag it sideways (P4), as far
// as its edges, and it settles back on its own this long after the drag.
export const WORLD_WIDTH = 1200;
export const PAN_SETTLES_MS = 8000;

/** How far the world may be dragged sideways, `offset` px, in a scene `width` px wide: no further than its edges. */
export function clampPan(offset, width) {
  const reach = Math.max(0, Math.round((WORLD_WIDTH - width) / 2));
  return Math.max(-reach, Math.min(reach, Math.round(offset)));
}

/**
 * Who stands in the room: the guide (the home's main bot, who walks the person in) first, then the person looking, the
 * room's other people and its other bots; each { key, name, initials, userId, mine } for a person or { key, name, bot,
 * leader, working } for a bot. In a quiet corner the guide stays outside, behind the door's glass: only the two people
 * stand there. `places` is how many stand (castPlaces), the rest counted in `more`; `leader` is the bot leading the room
 * (D-197: it uses the room's computer and runs its routines), standing or not, and `working` the ids of its bots at work.
 * `invited` are those invited into the room who haven't joined yet (roomInvitations.js invitedFigures, J10): they stand
 * after its people, greyed with an envelope, { key, name, initials, email, invited }.
 * @param {{ chat: object, me: string, guide: object | null, scene?: string, places?: number, working?: string[], invited?: object[] }} room
 */
export function sceneCast({ chat, me, guide: walksIn, scene = "", places = SCENE_PLACES, working = [], invited = [] }) {
  const guide = scene === QUIET_SCENE ? null : walksIn;
  const leads = (id) => chat?.leaderBotId != null && String(chat.leaderBotId) === String(id);
  const works = (id) => working.some((busy) => String(busy) === String(id));
  const people = (chat?.people || []).map((person) => ({
    key: `person-${person.userId}`,
    name: String(person.userId) === String(me) ? "You" : String(person.name || "").trim().split(/\s+/u)[0] || "Someone",
    initials: initialsOf(person.name),
    userId: String(person.userId),
    mine: String(person.userId) === String(me)
  })).sort((a, b) => Number(b.mine) - Number(a.mine));
  const bots = (chat?.bots || []).map((member) => botFace(member))
    .filter((bot) => !walksIn || String(bot.id) !== String(walksIn.id))
    .map((bot) => ({ key: `bot-${bot.id}`, name: bot.name, bot, leader: leads(bot.id), working: works(bot.id) }));
  const all = [
    ...(guide ? [{ key: `bot-${guide.id}`, name: guide.name, bot: guide, guide: true, leader: leads(guide.id), working: works(guide.id) }] : []),
    ...people,
    ...invited,
    ...bots
  ];
  return { shown: all.slice(0, places), more: Math.max(0, all.length - places), leader: all.find((member) => member.leader) || null };
}
