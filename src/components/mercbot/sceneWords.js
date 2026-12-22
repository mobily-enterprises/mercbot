import { joinNames } from "./chatView.js";
import { QUIET_SCENE, sceneCast } from "./roomScenes.js";

// Drawn things in words (amazing mode, plan item 18, plan-review gap 9): a room's picture is a region whose name says
// what the eye sees there, where the person is, who's in it, who's at work and what its things hold; a call is heard as
// it comes, with the key that answers it. Pure, so the words are tested once.

/** What a thing holds, as words: its count's noun. */
const HOLDS = Object.freeze([["tasks", "recurring task", "recurring tasks"], ["files", "file", "files"], ["pinned", "pinned page", "pinned pages"]]);

/**
 * A room's picture in words: "Launch party · you, Anna, Tom, Penny, Mercbot · Penny is working · 3 recurring tasks". The
 * place (a quiet corner with its person; a room in the attic said so), everyone there (the person first, as "you", Mercbot
 * last, as he walked them in), who's at work, and what its things hold where that's been read (sceneCast and the
 * scene's counts, as MercbotRoomScene.vue has them).
 * @param {{ chat: object, title: string, me: string, guide: object | null, scene: string, working?: string[],
 *   counts?: Record<string, number> }} room
 */
export function sceneSummary({ chat, title, me, guide, scene, working = [], counts = {} }) {
  const cast = sceneCast({ chat, me, guide, scene, places: Number.POSITIVE_INFINITY, working });
  const place = scene === QUIET_SCENE ? `Quiet corner with ${title}` : chat.archivedAt ? `${title}, in the attic` : title;
  const named = (member) => (member.mine ? "you" : member.name);
  const there = [...cast.shown.filter((member) => !member.guide), ...cast.shown.filter((member) => member.guide)].map(named);
  const busy = cast.shown.filter((member) => member.working).map((member) => member.name);
  const holds = HOLDS.filter(([what]) => Number.isInteger(counts[what]))
    .map(([what, one, many]) => (counts[what] === 0 ? `no ${many}` : counts[what] === 1 ? `1 ${one}` : `${counts[what]} ${many}`));
  return [
    place,
    there.join(", "),
    busy.length ? `${joinNames(busy)} ${busy.length === 1 ? "is" : "are"} working` : "",
    ...holds
  ].filter(Boolean).join(" · ");
}

/** The key that answers the newest call, as a call says it. */
export const ANSWER_KEY = "Alt+G";

/**
 * A call as it's heard in the polite live region: "Rome trip is calling. Anna, in Rome trip: can you check the dates?
 * Alt+G to go there."
 * @param {{ title: string, line: string }} call
 */
export function callAnnouncement({ title, line }) {
  const said = String(line || "").trim();
  return `${title} is calling.${said ? ` ${said}${/[.?!]$/u.test(said) ? "" : "."}` : ""} ${ANSWER_KEY} to go there.`;
}
